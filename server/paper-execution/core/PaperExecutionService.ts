import type { SignalValidationResult } from "@shared/signalValidation";
import type { PaperAccountInitializeInput, PaperOpenPositionInput } from "@shared/paperExecution";
import type { FuturesMarketProvider } from "../../futures-intelligence/core/FuturesLiquidityTypes";
import type { PaperInstrumentRulesProvider } from "../providers/BinanceUsdMInstrumentRulesProvider";
import {
  calculatePaperMarkedNotional, calculatePaperUnrealizedPnl, closePaperPosition, PaperExecutionError,
  preparePaperPosition, sumPaperDecimals,
  type PaperAccountConfig, type PaperAccountSnapshot, type PaperSignalReviewScan,
} from "./PaperExecutionEngine";
import { DrizzlePaperExecutionStore } from "./DrizzlePaperExecutionStore";

export type PaperExecutionStore = Pick<DrizzlePaperExecutionStore,
  "createAccount" | "getAccount" | "getSignal" | "recordSignalReview" | "setSignalStatus" | "expireSignal" |
  "getOpenPositions" | "getPosition" | "listPositions" | "openPositionAtomic" |
  "closePositionAtomic" | "getPortfolio"
>;

function utcDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}
function addDecimals(left: string, right: string): string {
  return sumPaperDecimals([left, right]);
}
function formatScaled(value: bigint): string {
  const whole = value / 100_000_000n;
  const fraction = (value % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
function parseScaled(value: string): bigint {
  const negative = value.startsWith("-");
  const normalized = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = normalized.split(".");
  const scaled = BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0"));
  return negative ? -scaled : scaled;
}

export class PaperExecutionService {
  constructor(
    private readonly store: PaperExecutionStore,
    private readonly rulesProvider: PaperInstrumentRulesProvider,
    private readonly futuresProvider: FuturesMarketProvider,
    private readonly now: () => number = Date.now,
  ) {}

  async initializeAccount(userOpenId: string, input: PaperAccountInitializeInput) {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0) throw new PaperExecutionError("Invalid PAPER account clock");
    if (await this.store.getAccount(userOpenId)) throw new PaperExecutionError("PAPER account already exists");
    const config: PaperAccountConfig = {
      startingBalance: input.startingBalance,
      cashBalance: input.startingBalance,
      realizedDailyLoss: "0",
      dailyLossDate: utcDate(now),
      riskPerTradeBps: input.riskPerTradeBps,
      maxDailyLossBps: input.maxDailyLossBps,
      maxGrossExposureBps: input.maxGrossExposureBps,
      maxOpenPositions: input.maxOpenPositions,
      feeBps: input.feeBps,
      slippageBps: input.slippageBps,
    };
    return this.store.createAccount(userOpenId, config, now);
  }

  async recordSignalReview(userOpenId: string, validation: SignalValidationResult): Promise<boolean> {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new PaperExecutionError("Invalid signal review clock");
    }
    if (validation.status === "reviewable" && !validation.candidate) {
      throw new PaperExecutionError("Reviewable signal validation is missing its candidate");
    }
    const candidate = validation.status === "reviewable" ? validation.candidate : null;
    if (candidate && (
      !Number.isSafeInteger(candidate.createdAt) ||
      !Number.isSafeInteger(candidate.expiresAt) ||
      candidate.createdAt < 0 ||
      candidate.createdAt !== validation.provenance.validatedAt ||
      candidate.expiresAt <= candidate.createdAt ||
      candidate.expiresAt <= now ||
      candidate.symbol !== validation.provenance.symbol ||
      candidate.interval !== validation.provenance.interval ||
      candidate.marketDataSource !== validation.provenance.marketDataSource ||
      candidate.marketRunId !== validation.provenance.marketRunId
    )) {
      throw new PaperExecutionError("Signal candidate metadata does not match server validation provenance");
    }
    const scan: PaperSignalReviewScan = {
      userOpenId,
      marketRunId: validation.provenance.marketRunId,
      validationDigest: validation.provenance.validationDigest,
      marketEvidenceDigest: validation.provenance.marketEvidenceDigest,
      marketDataSource: validation.provenance.marketDataSource,
      symbol: validation.provenance.symbol,
      interval: validation.provenance.interval,
      scannedAt: validation.provenance.validatedAt,
      validationStatus: validation.status,
      candidate: candidate ? {
        signalId: candidate.signalId,
        direction: candidate.direction,
        symbol: candidate.symbol,
        interval: candidate.interval,
        marketDataSource: candidate.marketDataSource,
        marketRunId: candidate.marketRunId,
        thesisCodes: candidate.thesisCodes,
        createdAt: candidate.createdAt,
        expiresAt: candidate.expiresAt,
      } : null,
    };
    return this.store.recordSignalReview(scan, now);
  }

  async acceptSignal(userOpenId: string, signalId: string) {
    return this.store.setSignalStatus(userOpenId, signalId, "accepted", this.now());
  }

  async dismissSignal(userOpenId: string, signalId: string) {
    return this.store.setSignalStatus(userOpenId, signalId, "dismissed", this.now());
  }

  private async accountSnapshot(userOpenId: string, now: number): Promise<{
    account: NonNullable<Awaited<ReturnType<PaperExecutionStore["getAccount"]>>>;
    openPositions: Awaited<ReturnType<DrizzlePaperExecutionStore["getOpenPositions"]>>;
    snapshot: PaperAccountSnapshot;
    riskDailyLoss: string;
    realizedDailyLossForToday: string;
    currentOpenNotional: string;
    storedOpenNotional: string;
    markPrices: Record<string, { markPrice: string; fetchedAt: number; source: string }>;
  }> {
    const account = await this.store.getAccount(userOpenId);
    if (!account) throw new PaperExecutionError("PAPER account is not initialized");
    const openPositions = await this.store.getOpenPositions(userOpenId);
    const storedOpenNotional = sumPaperDecimals(openPositions.map(position => position.notional));
    const day = utcDate(now);
    const dailyLossForToday = account.dailyLossDate === day ? account.realizedDailyLoss : "0";
    const markSnapshots = await Promise.all([...new Set(openPositions.map(position => position.symbol))].map(async symbol => {
      const snapshot = await this.futuresProvider.fetchSnapshot(symbol, 5);
      return [symbol, snapshot] as const;
    }));
    const markBySymbol = new Map(markSnapshots.map(([symbol, snapshot]) => [symbol, snapshot.markPrice] as const));
    const markPrices = Object.fromEntries(markSnapshots.map(([symbol, snapshot]) => [symbol, {
      markPrice: snapshot.markPrice, fetchedAt: snapshot.fetchedAt, source: snapshot.source,
    }]));
    const markedNotionals = openPositions.map(position => calculatePaperMarkedNotional(
      position, markBySymbol.get(position.symbol)!,
    ));
    const currentOpenNotional = sumPaperDecimals(markedNotionals);
    const unrealized = openPositions.map(position => calculatePaperUnrealizedPnl(
      position, markBySymbol.get(position.symbol)!, account.feeBps, account.slippageBps,
    ).netUnrealizedPnl);
    const equity = addDecimals(addDecimals(account.cashBalance, storedOpenNotional), sumPaperDecimals(unrealized));
    const adverseOpenLoss = sumPaperDecimals(unrealized.map(value => {
      const scaled = parseScaled(value);
      return scaled < 0n ? formatScaled(-scaled) : "0";
    }));
    const riskDailyLoss = addDecimals(dailyLossForToday, adverseOpenLoss);
    const snapshot: PaperAccountSnapshot = {
      ...account, realizedDailyLoss: riskDailyLoss, equity,
      currentOpenNotional, openPositions: openPositions.length, snapshotAt: now,
    };
    if (parseScaled(equity) <= 0n) throw new PaperExecutionError("PAPER account equity is exhausted");
    return { account, openPositions, snapshot, riskDailyLoss, realizedDailyLossForToday: dailyLossForToday, currentOpenNotional, storedOpenNotional, markPrices };
  }

  async openPosition(userOpenId: string, input: PaperOpenPositionInput) {
    const [account, signal] = await Promise.all([
      this.store.getAccount(userOpenId),
      this.store.getSignal(userOpenId, input.signalId),
    ]);
    if (!account) throw new PaperExecutionError("Initialize a PAPER account before opening a position");
    if (!signal || signal.status !== "accepted") {
      throw new PaperExecutionError("Signal must be manually accepted before PAPER opening");
    }
    const assertFreshSignal = async (now: number, stage: string) => {
      const fresh = Number.isSafeInteger(signal.createdAt) &&
        Number.isSafeInteger(signal.expiresAt) &&
        signal.createdAt >= 0 &&
        signal.expiresAt > signal.createdAt &&
        now >= signal.createdAt &&
        now < signal.expiresAt;
      if (fresh) return;
      if (Number.isSafeInteger(signal.expiresAt) && now >= signal.expiresAt) {
        await this.store.expireSignal(userOpenId, signal.signalId, now);
      }
      throw new PaperExecutionError(`Signal approval expired or invalid ${stage}; generate and approve a fresh signal`);
    };
    const preflightNow = this.now();
    await assertFreshSignal(preflightNow, "before PAPER opening");
    const [instrument, market] = await Promise.all([
      this.rulesProvider.getRules(signal.symbol),
      this.futuresProvider.fetchSnapshot(signal.symbol, 5),
    ]);
    const riskNow = this.now();
    await assertFreshSignal(riskNow, "during market-data validation");
    const snapshot = await this.accountSnapshot(userOpenId, riskNow);
    const nowAfterSnapshot = this.now();
    await assertFreshSignal(nowAfterSnapshot, "during risk evaluation");
    snapshot.snapshot.snapshotAt = nowAfterSnapshot;
    const result = preparePaperPosition({
      userOpenId, account: snapshot.snapshot, signal, instrument,
      markPrice: market.markPrice, executionPriceSource: market.source,
      instrumentRulesSource: this.rulesProvider.id,
      stopPrice: input.stopPrice, targetPrice: input.targetPrice,
      currentOpenPositions: snapshot.openPositions.length, now: nowAfterSnapshot,
    });
    if (result.status !== "opened" || !result.position || !result.accountCashBalanceAfter) return result;

    const position = await this.store.openPositionAtomic({
      userOpenId, signalId: signal.signalId, position: result.position,
      expectedCashBalance: account.cashBalance,
      expectedDailyLoss: account.realizedDailyLoss,
      expectedDailyLossDate: account.dailyLossDate,
      expectedOpenNotional: snapshot.storedOpenNotional,
      expectedOpenPositions: snapshot.openPositions.length,
      newCashBalance: result.accountCashBalanceAfter,
      newDailyLoss: snapshot.realizedDailyLossForToday,
      dailyLossDate: utcDate(nowAfterSnapshot),
      expectedSignalCreatedAt: signal.createdAt,
      expectedSignalExpiresAt: signal.expiresAt,
      now: nowAfterSnapshot,
    });
    return { ...result, position };
  }

  async closePosition(userOpenId: string, positionId: number, reason: "manual" | "stop_loss" | "take_profit" = "manual") {
    const now = this.now();
    const [account, position] = await Promise.all([
      this.store.getAccount(userOpenId),
      this.store.getPosition(userOpenId, positionId),
    ]);
    if (!account || !position || position.status !== "open") {
      throw new PaperExecutionError("Open PAPER position was not found");
    }
    const market = await this.futuresProvider.fetchSnapshot(position.symbol, 5);
    const day = utcDate(now);
    const dailyLossForToday = account.dailyLossDate === day ? account.realizedDailyLoss : "0";
    const result = closePaperPosition({
      position, markPrice: market.markPrice,
      accountCashBalance: account.cashBalance,
      realizedDailyLoss: dailyLossForToday,
      feeBps: account.feeBps, slippageBps: account.slippageBps,
      now, reason,
    });
    const closedPosition = await this.store.closePositionAtomic({
      userOpenId, positionId, closedPosition: result.position,
      expectedCashBalance: account.cashBalance,
      expectedDailyLoss: account.realizedDailyLoss,
      expectedDailyLossDate: account.dailyLossDate,
      newCashBalance: result.cashBalanceAfter,
      newDailyLoss: result.realizedDailyLossAfter,
      dailyLossDate: day,
      now,
    });
    return { ...result, position: closedPosition };
  }

  async syncPositions(userOpenId: string) {
    const positions = await this.store.getOpenPositions(userOpenId);
    const closed = [];
    for (const position of positions) {
      const snapshot = await this.futuresProvider.fetchSnapshot(position.symbol, 5);
      const mark = Number(snapshot.markPrice);
      const stop = Number(position.stopPrice);
      const target = Number(position.targetPrice);
      const reason = position.side === "LONG"
        ? mark <= stop ? "stop_loss" : mark >= target ? "take_profit" : null
        : mark >= stop ? "stop_loss" : mark <= target ? "take_profit" : null;
      if (reason) closed.push(await this.closePosition(userOpenId, position.id!, reason));
    }
    return { checked: positions.length, closed, executionMode: "PAPER" as const, exchangeOrderSent: false as const };
  }

  async getPortfolio(userOpenId: string) {
    const now = this.now();
    const portfolio = await this.store.getPortfolio(userOpenId);
    if (!portfolio.account) {
      return { ...portfolio, equity: null, currentOpenNotional: "0", markPrices: {}, markToMarketAvailable: false, executionMode: "PAPER" as const, exchangeOrderSent: false as const, executionEligible: false as const };
    }
    const openPositions = portfolio.positions.filter(position => position.status === "open");
    const currentOpenNotional = sumPaperDecimals(openPositions.map(position => position.notional));
    try {
      const snapshot = await this.accountSnapshot(userOpenId, now);
      return {
        account: snapshot.account,
        positions: portfolio.positions,
        signals: portfolio.signals,
        events: portfolio.events,
        equity: snapshot.snapshot.equity,
        currentOpenNotional: snapshot.currentOpenNotional,
        markPrices: snapshot.markPrices,
        openPositions: snapshot.openPositions.length,
        markToMarketAvailable: true,
        executionMode: "PAPER" as const,
        exchangeOrderSent: false as const,
        executionEligible: false as const,
      };
    } catch {
      return {
        account: portfolio.account,
        positions: portfolio.positions,
        signals: portfolio.signals,
        events: portfolio.events,
        equity: null,
        currentOpenNotional,
        markPrices: null,
        openPositions: openPositions.length,
        markToMarketAvailable: false,
        executionMode: "PAPER" as const,
        exchangeOrderSent: false as const,
        executionEligible: false as const,
      };
    }
  }
}
