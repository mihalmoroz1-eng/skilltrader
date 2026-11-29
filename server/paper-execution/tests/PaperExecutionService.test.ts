import { describe, expect, it, vi } from "vitest";
import type { FuturesMarketProvider, FuturesRawSnapshot } from "../../futures-intelligence/core/FuturesLiquidityTypes";
import type { PaperInstrumentRulesProvider } from "../providers/BinanceUsdMInstrumentRulesProvider";
import type { PaperExecutionStore } from "../core/PaperExecutionService";
import { PaperExecutionService, PaperMarketDataFreshnessError, PaperSignalRevalidationError } from "../core/PaperExecutionService";
import type { PaperSignalRevalidationResult } from "../core/PaperSignalRevalidator";
import type { PaperAccountRecord } from "../core/DrizzlePaperExecutionStore";
import type { PaperPosition, PaperSignalRecord } from "../core/PaperExecutionEngine";
import type { SignalCandidate, SignalValidationResult } from "@shared/signalValidation";

const now = Date.UTC(2027, 0, 15, 12);
const account: PaperAccountRecord = {
  userOpenId: "user-1", currency: "USDT", startingBalance: "10000", cashBalance: "10000",
  realizedDailyLoss: "0", dailyLossDate: "2027-01-15",
  riskPerTradeBps: 50, maxDailyLossBps: 200, maxGrossExposureBps: 10000,
  maxOpenPositions: 3, feeBps: 5, slippageBps: 5,
};
const signal: PaperSignalRecord = {
  userOpenId: "user-1", signalId: "a".repeat(24), marketRunId: "market-run",
  validationDigest: "b".repeat(64), marketEvidenceDigest: "c".repeat(64),
  marketDataSource: "binance-spot", symbol: "BTCUSDT", interval: "15m", direction: "LONG",
  thesisCodes: ["close_above_ema20"], createdAt: now - 60_000, expiresAt: now + 240_000, status: "accepted",
};
const rules = { symbol: "BTCUSDT", contractMultiplier: "1", tickSize: "0.1", quantityStep: "0.001", minimumQuantity: "0.001" };
const snapshot: FuturesRawSnapshot = {
  symbol: "BTCUSDT", source: "binance-usdm-futures", fetchedAt: now - 500,
  orderBook: { lastUpdateId: 1, bids: [{ price: "100", quantity: "5" }], asks: [{ price: "100.1", quantity: "5" }] },
  markPrice: "100.05", indexPrice: "100", fundingRate: "0.0001", nextFundingTime: now + 1000, openInterest: "1000",
};

function makeHarness(options: { account?: PaperAccountRecord; signal?: PaperSignalRecord; positions?: PaperPosition[]; marketSnapshot?: FuturesRawSnapshot; marketSnapshots?: FuturesRawSnapshot[]; marketError?: Error; clock?: () => number; revalidationStatus?: "valid" | "rejected" | "inconclusive"; revalidationReason?: string } = {}) {
  let currentAccount = { ...(options.account ?? account) };
  let currentSignal = { ...(options.signal ?? signal) };
  let positions = [...(options.positions ?? [])];
  const store = {
    createAccount: vi.fn(async () => currentAccount),
    getAccount: vi.fn(async () => currentAccount),
    getSignal: vi.fn(async () => currentSignal),
    recordSignalReview: vi.fn(async (_scan: Parameters<PaperExecutionStore["recordSignalReview"]>[0], _now: number) => false),
    expireSignal: vi.fn(async () => undefined),
    setSignalStatus: vi.fn(async (_user: string, _id: string, status: "accepted" | "dismissed", _at: number, _audit?: unknown) => {
      currentSignal = { ...currentSignal, status };
      return currentSignal;
    }),
    supersedeSignal: vi.fn(async (_user: string, _id: string, _at: number, _audit: unknown) => {
      currentSignal = { ...currentSignal, status: "superseded" };
      return true;
    }),
    getOpenPositions: vi.fn(async () => positions.filter(position => position.status === "open")),
    getPosition: vi.fn(async (_user: string, id: number) => positions.find(position => position.id === id) ?? null),
    listPositions: vi.fn(async () => positions),
    openPositionAtomic: vi.fn(async (input: Parameters<PaperExecutionStore["openPositionAtomic"]>[0]) => {
      currentAccount = { ...currentAccount, cashBalance: input.newCashBalance, realizedDailyLoss: input.newDailyLoss, dailyLossDate: input.dailyLossDate };
      currentSignal = { ...currentSignal, status: "consumed" };
      const position = { ...input.position, id: 1 };
      positions.push(position);
      return position;
    }),
    closePositionAtomic: vi.fn(async (input: Parameters<PaperExecutionStore["closePositionAtomic"]>[0]) => {
      currentAccount = { ...currentAccount, cashBalance: input.newCashBalance, realizedDailyLoss: input.newDailyLoss, dailyLossDate: input.dailyLossDate };
      positions = positions.map(position => position.id === input.positionId ? input.closedPosition : position);
      return input.closedPosition;
    }),
    getPortfolio: vi.fn(async () => ({ account: currentAccount, positions, signals: [currentSignal], events: [] })),
  } as unknown as PaperExecutionStore;
  const rulesProvider: PaperInstrumentRulesProvider = {
    id: "binance-usdm-instrument-rules", getRules: vi.fn(async () => rules),
  };
  let marketSnapshotIndex = 0;
  const futuresProvider: FuturesMarketProvider = { id: "binance-usdm-futures", fetchSnapshot: vi.fn(async () => { if (options.marketError) throw options.marketError; const current = options.marketSnapshots?.[marketSnapshotIndex] ?? options.marketSnapshot ?? snapshot; marketSnapshotIndex += 1; return current; }) };
  const revalidationStatus = options.revalidationStatus ?? "valid";
  const revalidation: PaperSignalRevalidationResult = {
    status: revalidationStatus,
    reasonCode: (options.revalidationReason ?? (
      revalidationStatus === "valid" ? "multi_timeframe_aligned" :
      revalidationStatus === "rejected" ? "primary_thesis_changed" : "multi_timeframe_insufficient"
    )) as PaperSignalRevalidationResult["reasonCode"],
    checkedAt: now,
    digest: "d".repeat(64),
    primaryDirection: revalidationStatus === "rejected" ? "SHORT" : "LONG",
    confirmationIntervals: ["1h", "4h"],
    multiTimeframe: {
      status: revalidationStatus === "valid" ? "aligned" : revalidationStatus === "rejected" ? "conflict" : "insufficient",
      primaryDirection: "LONG",
      confirmations: [],
      reasonCode: revalidationStatus === "valid" ? "multi_timeframe_aligned" : revalidationStatus === "rejected" ? "multi_timeframe_conflict" : "multi_timeframe_insufficient",
      checkedAt: now,
      digest: "e".repeat(64),
    },
  };
  const signalRevalidator = {
    revalidate: vi.fn(async () => revalidation),
  };
  const service = new PaperExecutionService(store, rulesProvider, futuresProvider, options.clock ?? (() => now), signalRevalidator);
  return { service, store, rulesProvider, futuresProvider, signalRevalidator, getAccount: () => currentAccount, getSignal: () => currentSignal, getPositions: () => positions };
}


function createSignalValidation(status: "reviewable" | "no_candidate"): SignalValidationResult {
  const candidate: SignalCandidate | null = status === "reviewable" ? {
    signalId: "f".repeat(24),
    direction: "LONG" as const,
    symbol: "BTCUSDT",
    interval: "15m",
    marketDataSource: "binance-spot",
    thesisCodes: ["close_above_ema20", "ema20_above_ema50", "trend_structure_up"],
    marketRunId: "market-run-next",
    createdAt: now,
    expiresAt: now + 5 * 60_000,
  } : null;
  return {
    status,
    candidate,
    checks: [
      { key: "market_data_integrity", state: "passed", reasonCode: "approved_source_and_fresh_data" },
      { key: "agent_consensus", state: "passed", reasonCode: "critic_consensus_confirmed" },
      { key: "directional_evidence", state: status === "reviewable" ? "passed" : "failed", reasonCode: status === "reviewable" ? "uptrend_evidence_aligned" : "directional_evidence_incomplete" },
      { key: "strategy_alignment", state: status === "reviewable" ? "passed" : "failed", reasonCode: status === "reviewable" ? "strategy_alignment_confirmed" : "strategy_context_not_trend_aligned" },
      { key: "technical_risk_gate", state: "passed", reasonCode: "technical_risk_clear" },
      { key: "account_risk_engine", state: "not_connected", reasonCode: "account_risk_engine_not_integrated" },
      { key: "multi_timeframe_alignment", state: "passed", reasonCode: "multi_timeframe_aligned" },
    ],
    rejectedReasonCodes: status === "reviewable" ? [] : ["no_supported_directional_candidate"],
    warnings: ["Review only"],
    provenance: {
      marketRunId: "market-run-next",
      marketDataSource: "binance-spot",
      symbol: "BTCUSDT",
      interval: "15m",
      marketEvidenceDigest: "a".repeat(64),
      validationDigest: "b".repeat(64),
      validatedAt: now,
    },
    executionEligible: false,
    requiresSeparateAccountRiskEngine: true,
    manualReviewOnly: true,
  };
}

describe("PAPER execution service", () => {
  it("fails closed when the PAPER service has no market revalidator configured", async () => {
    const h = makeHarness({ signal: { ...signal, status: "pending" } });
    const serviceWithoutRevalidator = new PaperExecutionService(
      h.store, h.rulesProvider, h.futuresProvider, () => now,
    );

    await expect(serviceWithoutRevalidator.acceptSignal("user-1", signal.signalId))
      .rejects.toMatchObject({ status: "inconclusive", reasonCode: "revalidator_not_configured" });
    expect(h.store.setSignalStatus).not.toHaveBeenCalled();
    expect(h.getSignal().status).toBe("pending");
  });

  it("accepts a pending candidate only after fresh primary and higher-timeframe revalidation", async () => {
    const h = makeHarness({ signal: { ...signal, status: "pending" } });

    const accepted = await h.service.acceptSignal("user-1", signal.signalId);

    expect(accepted.status).toBe("accepted");
    expect(h.signalRevalidator.revalidate).toHaveBeenCalledOnce();
    expect(h.signalRevalidator.revalidate).toHaveBeenCalledWith(expect.objectContaining({
      signalId: signal.signalId,
      status: "pending",
    }));
    expect(h.store.setSignalStatus).toHaveBeenCalledWith(
      "user-1",
      signal.signalId,
      "accepted",
      now,
      expect.objectContaining({ digest: "d".repeat(64), multiTimeframeStatus: "aligned" }),
    );
  });

  it("supersedes a candidate when fresh market evidence no longer supports its direction", async () => {
    const h = makeHarness({
      signal: { ...signal, status: "pending" },
      revalidationStatus: "rejected",
      revalidationReason: "primary_thesis_changed",
    });

    await expect(h.service.acceptSignal("user-1", signal.signalId))
      .rejects.toBeInstanceOf(PaperSignalRevalidationError);

    expect(h.getSignal().status).toBe("superseded");
    expect(h.store.supersedeSignal).toHaveBeenCalledOnce();
    expect(h.store.setSignalStatus).not.toHaveBeenCalled();
  });

  it("keeps a candidate pending when trusted fresh market data is unavailable", async () => {
    const h = makeHarness({
      signal: { ...signal, status: "pending" },
      revalidationStatus: "inconclusive",
    });

    await expect(h.service.acceptSignal("user-1", signal.signalId))
      .rejects.toMatchObject({ status: "inconclusive" });

    expect(h.getSignal().status).toBe("pending");
    expect(h.store.supersedeSignal).not.toHaveBeenCalled();
    expect(h.store.setSignalStatus).not.toHaveBeenCalled();
  });

  it("opens only a fresh accepted server signal and consumes it atomically", async () => {
    const h = makeHarness();
    const result = await h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    });
    expect(result.status).toBe("opened");
    expect(result.position?.entryPrice).toBe("100.2");
    expect(result.position?.marketDataSource).toBe("binance-spot");
    expect(result.position?.executionPriceSource).toBe("binance-usdm-futures");
    expect(result.position?.instrumentRulesSource).toBe("binance-usdm-instrument-rules");
    expect(h.getSignal().status).toBe("consumed");
    expect(h.store.openPositionAtomic).toHaveBeenCalledOnce();
    expect(vi.mocked(h.store.openPositionAtomic).mock.calls[0][0].expectedSignalExpiresAt).toBe(signal.expiresAt);
    expect(vi.mocked(h.store.openPositionAtomic).mock.calls[0][0].revalidationAudit).toMatchObject({
      digest: "d".repeat(64),
      multiTimeframeStatus: "aligned",
    });
    expect(h.signalRevalidator.revalidate).toHaveBeenCalledOnce();
    expect(result.exchangeOrderSent).toBe(false);
  });

  it("supersedes an accepted signal when the thesis changes before PAPER opening", async () => {
    const h = makeHarness({
      revalidationStatus: "rejected",
      revalidationReason: "primary_thesis_changed",
    });

    await expect(h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    })).rejects.toBeInstanceOf(PaperSignalRevalidationError);

    expect(h.getSignal().status).toBe("superseded");
    expect(h.store.supersedeSignal).toHaveBeenCalledOnce();
    expect(h.store.openPositionAtomic).not.toHaveBeenCalled();
  });

  it("blocks PAPER opening without changing an accepted signal when fresh data is inconclusive", async () => {
    const h = makeHarness({ revalidationStatus: "inconclusive" });

    await expect(h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    })).rejects.toMatchObject({ status: "inconclusive" });

    expect(h.getSignal().status).toBe("accepted");
    expect(h.store.supersedeSignal).not.toHaveBeenCalled();
    expect(h.store.openPositionAtomic).not.toHaveBeenCalled();
  });

  it("rejects expired signals before querying market or instrument providers", async () => {
    const expired = { ...signal, createdAt: now - 5 * 60_000 - 1, expiresAt: now - 1 };
    const h = makeHarness({ signal: expired });
    await expect(h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    })).rejects.toThrow(/approval expired/);
    expect(h.store.expireSignal).toHaveBeenCalledWith("user-1", signal.signalId, now);
    expect(h.rulesProvider.getRules).not.toHaveBeenCalled();
    expect(h.futuresProvider.fetchSnapshot).not.toHaveBeenCalled();
  });

  it("persists a reviewable candidate with the exact server-issued expiry", async () => {
    const h = makeHarness();
    vi.mocked(h.store.recordSignalReview).mockResolvedValue(true);

    const stored = await h.service.recordSignalReview("user-1", createSignalValidation("reviewable"));

    expect(stored).toBe(true);
    expect(h.store.recordSignalReview).toHaveBeenCalledOnce();
    const [scan, recordedAt] = vi.mocked(h.store.recordSignalReview).mock.calls[0];
    expect(recordedAt).toBe(now);
    expect(scan.candidate?.createdAt).toBe(now);
    expect(scan.candidate?.expiresAt).toBe(now + 5 * 60_000);
    expect(scan.validationStatus).toBe("reviewable");
    expect(scan.symbol).toBe("BTCUSDT");
    expect(scan.interval).toBe("15m");
  });

  it("records a fresh no-candidate scan so the store can supersede an older approval", async () => {
    const h = makeHarness();

    const stored = await h.service.recordSignalReview("user-1", createSignalValidation("no_candidate"));

    expect(stored).toBe(false);
    const [scan] = vi.mocked(h.store.recordSignalReview).mock.calls[0];
    expect(scan.validationStatus).toBe("no_candidate");
    expect(scan.candidate).toBeNull();
    expect(scan.marketRunId).toBe("market-run-next");
  });

  it("resets only the new UTC day's realized loss when opening after rollover", async () => {
    const previousDay = { ...account, dailyLossDate: "2027-01-14", realizedDailyLoss: "75" };
    const h = makeHarness({ account: previousDay });
    await h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    });
    const atomicInput = vi.mocked(h.store.openPositionAtomic).mock.calls[0][0];
    expect(atomicInput.expectedDailyLoss).toBe("75");
    expect(atomicInput.newDailyLoss).toBe("0");
    expect(atomicInput.dailyLossDate).toBe("2027-01-15");
  });

  it("calculates equity from reserved entry notional plus unrealized PnL without double counting mark movement", async () => {
    const position: PaperPosition = {
      id: 11, userOpenId: "user-1", signalId: "e".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "98", targetPrice: "120", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const markedSnapshot = { ...snapshot, markPrice: "110.0" };
    const h = makeHarness({
      account: { ...account, cashBalance: "8999.5" },
      positions: [position],
      marketSnapshot: markedSnapshot,
    });
    const portfolio = await h.service.getPortfolio("user-1");
    expect(portfolio.currentOpenNotional).toBe("1100");
    expect(portfolio.equity).toBe("10097.9505");
    expect(portfolio.markToMarketAvailable).toBe(true);
  });

  it("checks account mark-price freshness after the provider fetch completes", async () => {
    const existingPosition: PaperPosition = {
      id: 25, userOpenId: "user-1", signalId: "2".repeat(24), marketRunId: "run",
      symbol: "ETHUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "1", notional: "100",
      entryPrice: "100", stopPrice: "98", targetPrice: "120", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.05", status: "open", openedAt: now - 60_000, feesPaid: "0.05",
    };
    let clockCall = 0;
    const clockTimes = [now, now + 10, now + 20, now + 30];
    const h = makeHarness({
      positions: [existingPosition],
      marketSnapshots: [
        { ...snapshot, fetchedAt: now + 5 },
        { ...snapshot, symbol: "ETHUSDT", fetchedAt: now + 15 },
      ],
      clock: () => clockTimes[Math.min(clockCall++, clockTimes.length - 1)],
    });

    const result = await h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    });

    expect(result.status).toBe("opened");
    expect(h.futuresProvider.fetchSnapshot).toHaveBeenCalledTimes(2);
    expect(h.store.openPositionAtomic).toHaveBeenCalledOnce();
  });

  it("blocks opening a PAPER position when the current mark quote is stale", async () => {
    const h = makeHarness({ marketSnapshot: { ...snapshot, fetchedAt: now - 30_001 } });
    await expect(h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    })).rejects.toBeInstanceOf(PaperMarketDataFreshnessError);
    expect(h.store.openPositionAtomic).not.toHaveBeenCalled();
    expect(h.getPositions()).toHaveLength(0);
  });

  it("rejects future-dated market quotes when opening a position", async () => {
    const h = makeHarness({ marketSnapshot: { ...snapshot, fetchedAt: now + 1 } });
    await expect(h.service.openPosition("user-1", {
      signalId: signal.signalId, stopPrice: "98", targetPrice: "104",
    })).rejects.toThrow(/stale or unavailable/);
    expect(h.store.openPositionAtomic).not.toHaveBeenCalled();
  });

  it("does not close a position using a stale mark quote", async () => {
    const position: PaperPosition = {
      id: 21, userOpenId: "user-1", signalId: "d".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "98", targetPrice: "104", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const h = makeHarness({ positions: [position], marketSnapshot: { ...snapshot, fetchedAt: now - 30_001 } });
    await expect(h.service.closePosition("user-1", position.id!)).rejects.toBeInstanceOf(PaperMarketDataFreshnessError);
    expect(h.store.closePositionAtomic).not.toHaveBeenCalled();
    expect(h.getPositions()[0].status).toBe("open");
  });

  it("defers stop/target synchronization if the mark quote is stale", async () => {
    const position: PaperPosition = {
      id: 22, userOpenId: "user-1", signalId: "e".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "101", targetPrice: "104", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const h = makeHarness({ positions: [position], marketSnapshot: { ...snapshot, markPrice: "100.5", fetchedAt: now - 30_001 } });
    const result = await h.service.syncPositions("user-1");
    expect(result.checked).toBe(1);
    expect(result.closed).toHaveLength(0);
    expect(result.deferred).toEqual([{ positionId: 22, symbol: "BTCUSDT", reasonCode: "quote_stale" }]);
    expect(h.store.closePositionAtomic).not.toHaveBeenCalled();
  });

  it("reports stale mark data instead of publishing an equity value", async () => {
    const position: PaperPosition = {
      id: 23, userOpenId: "user-1", signalId: "f".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "98", targetPrice: "120", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const h = makeHarness({ positions: [position], marketSnapshot: { ...snapshot, fetchedAt: now - 30_001 } });
    const portfolio = await h.service.getPortfolio("user-1");
    expect(portfolio.equity).toBeNull();
    expect(portfolio.markToMarketAvailable).toBe(false);
    expect(portfolio.markPrices?.BTCUSDT).toMatchObject({
      status: "stale",
      reasonCode: "quote_stale",
      dataAgeMs: 30_001,
    });
    expect(portfolio.marketDataWarning).toBe("PAPER_MARKET_DATA_UNAVAILABLE");
  });

  it("reports unavailable quote diagnostics when the market provider fails", async () => {
    const position: PaperPosition = {
      id: 24, userOpenId: "user-1", signalId: "1".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "98", targetPrice: "120", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const h = makeHarness({ positions: [position], marketError: new Error("provider unavailable") });
    const portfolio = await h.service.getPortfolio("user-1");
    expect(portfolio.equity).toBeNull();
    expect(portfolio.markPrices?.BTCUSDT).toMatchObject({
      status: "unavailable",
      reasonCode: "quote_unavailable",
    });
  });

  it("closes a virtual position at a public mark and records the ledger update", async () => {
    const position: PaperPosition = {
      id: 9, userOpenId: "user-1", signalId: "d".repeat(24), marketRunId: "run",
      symbol: "BTCUSDT", interval: "15m", marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures", instrumentRulesSource: "binance-usdm-instrument-rules",
      side: "LONG", quantity: "10", notional: "1000",
      entryPrice: "100", stopPrice: "98", targetPrice: "104", contractMultiplier: "1",
      tickSize: "0.1", entryFee: "0.5", status: "open", openedAt: now - 60_000, feesPaid: "0.5",
    };
    const h = makeHarness({ account: { ...account, cashBalance: "8999.5" }, positions: [position] });
    const result = await h.service.closePosition("user-1", 9);
    expect(result.position.status).toBe("closed");
    expect(result.position.netPnl).toBeDefined();
    expect(h.store.closePositionAtomic).toHaveBeenCalledOnce();
    expect(result.exchangeOrderSent).toBe(false);
  });
});
