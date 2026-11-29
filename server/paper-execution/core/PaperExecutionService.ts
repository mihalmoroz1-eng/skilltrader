import type { SignalValidationResult } from "@shared/signalValidation";
import type { PaperAccountInitializeInput, PaperOpenPositionInput } from "@shared/paperExecution";
import type { FuturesMarketProvider, FuturesRawSnapshot } from "../../futures-intelligence/core/FuturesLiquidityTypes";
import type { PaperInstrumentRulesProvider } from "../providers/BinanceUsdMInstrumentRulesProvider";
import {
  calculatePaperMarkedNotional, calculatePaperUnrealizedPnl, closePaperPosition, PaperExecutionError,
  preparePaperPosition, sumPaperDecimals,
  type PaperAccountConfig, type PaperAccountSnapshot, type PaperSignalReviewScan,
  type PaperSignalRecord,
} from "./PaperExecutionEngine";
import { DrizzlePaperExecutionStore } from "./DrizzlePaperExecutionStore";
import type { PaperSignalRevalidator, PaperSignalRevalidationResult } from "./PaperSignalRevalidator";

export type PaperExecutionStore = Pick<DrizzlePaperExecutionStore,
  "createAccount" | "getAccount" | "getSignal" | "recordSignalReview" | "setSignalStatus" | "expireSignal" | "supersedeSignal" |
  "getOpenPositions" | "getPosition" | "listPositions" | "openPositionAtomic" |
  "closePositionAtomic" | "getPortfolio"
>;

export const PAPER_MAX_MARKET_DATA_AGE_MS = 30_000;

export type PaperMarketQuoteStatus = {
  symbol: string;
  status: "fresh" | "stale" | "unavailable";
  reasonCode:
    | "quote_fresh"
    | "quote_stale"
    | "quote_future_timestamp"
    | "quote_invalid_timestamp"
    | "quote_source_mismatch"
    | "quote_symbol_mismatch"
    | "invalid_mark_price"
    | "quote_unavailable";
  fetchedAt: number | null;
  dataAgeMs: number | null;
  source: string | null;
  markPrice: string | null;
};

export class PaperMarketDataFreshnessError extends PaperExecutionError {
  constructor(readonly quoteStatuses: Record<string, PaperMarketQuoteStatus>) {
    super("PAPER market data is stale or unavailable; position valuation and state changes are blocked");
    this.name = "PaperMarketDataFreshnessError";
  }
}

export class PaperSignalRevalidationError extends PaperExecutionError {
  constructor(
    readonly status: "rejected" | "inconclusive",
    readonly reasonCode: string,
  ) {
    super(status === "rejected"
      ? "Signal no longer matches the latest trusted market evidence"
      : "Signal revalidation could not be completed with trusted fresh market data");
    this.name = "PaperSignalRevalidationError";
  }
}

function inspectMarketQuote(
  snapshot: FuturesRawSnapshot | null,
  expectedSymbol: string,
  expectedSource: string,
  now: number,
): PaperMarketQuoteStatus {
  if (!snapshot) {
    return {
      symbol: expectedSymbol, status: "unavailable", reasonCode: "quote_unavailable",
      fetchedAt: null, dataAgeMs: null, source: null, markPrice: null,
    };
  }
  const dataAgeMs = Number.isSafeInteger(snapshot.fetchedAt) ? now - snapshot.fetchedAt : null;
  const base = {
    symbol: expectedSymbol,
    fetchedAt: Number.isSafeInteger(snapshot.fetchedAt) ? snapshot.fetchedAt : null,
    dataAgeMs,
    source: typeof snapshot.source === "string" ? snapshot.source : null,
    markPrice: typeof snapshot.markPrice === "string" ? snapshot.markPrice : null,
  };
  if (snapshot.symbol !== expectedSymbol) {
    return { ...base, status: "unavailable", reasonCode: "quote_symbol_mismatch" };
  }
  if (snapshot.source !== expectedSource) {
    return { ...base, status: "unavailable", reasonCode: "quote_source_mismatch" };
  }
  if (!Number.isSafeInteger(snapshot.fetchedAt) || snapshot.fetchedAt < 0) {
    return { ...base, status: "unavailable", reasonCode: "quote_invalid_timestamp" };
  }
  if (snapshot.fetchedAt > now) {
    return { ...base, status: "unavailable", reasonCode: "quote_future_timestamp" };
  }
  if (dataAgeMs === null || dataAgeMs > PAPER_MAX_MARKET_DATA_AGE_MS) {
    return { ...base, status: "stale", reasonCode: "quote_stale" };
  }
  const validDecimal = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,18})?$/.test(snapshot.markPrice);
  const markPrice = Number(snapshot.markPrice);
  if (!validDecimal || !Number.isFinite(markPrice) || markPrice <= 0) {
    return { ...base, status: "unavailable", reasonCode: "invalid_mark_price" };
  }
  return { ...base, status: "fresh", reasonCode: "quote_fresh" };
}

function assertFreshMarketQuote(
  snapshot: FuturesRawSnapshot,
  expectedSymbol: string,
  expectedSource: string,
  now: number,
): PaperMarketQuoteStatus {
  const status = inspectMarketQuote(snapshot, expectedSymbol, expectedSource, now);
  if (status.status !== "fresh") {
    throw new PaperMarketDataFreshnessError({ [expectedSymbol]: status });
  }
  return status;
}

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
    private readonly signalRevalidator?: PaperSignalRevalidator,
  ) {}

  private async revalidateSignal(
    userOpenId: string,
    signal: PaperSignalRecord,
  ): Promise<PaperSignalRevalidationResult> {
    if (!this.signalRevalidator) {
      throw new PaperSignalRevalidationError("inconclusive", "revalidator_not_configured");
    }

    let validation: PaperSignalRevalidationResult;
    try {
      validation = await this.signalRevalidator.revalidate(signal);
    } catch {
      throw new PaperSignalRevalidationError("inconclusive", "market_data_unavailable");
    }

    const completedAt = this.now();
    const timestampValid = Number.isSafeInteger(completedAt) && completedAt >= 0 &&
      Number.isSafeInteger(validation.checkedAt) && validation.checkedAt >= 0 &&
      validation.checkedAt <= completedAt &&
      completedAt - validation.checkedAt <= PAPER_MAX_MARKET_DATA_AGE_MS &&
      /^[a-f0-9]{64}$/.test(validation.digest);
    if (!timestampValid) {
      throw new PaperSignalRevalidationError("inconclusive", "revalidation_result_stale_or_invalid");
    }

    const audit = {
      checkedAt: validation.checkedAt,
      digest: validation.digest,
      reasonCode: validation.reasonCode,
      primaryDirection: validation.primaryDirection,
      confirmationIntervals: validation.confirmationIntervals,
      multiTimeframeStatus: validation.multiTimeframe?.status ?? null,
    } as const;

    if (validation.status === "rejected") {
      if (validation.reasonCode === "signal_expired") {
        await this.store.expireSignal(userOpenId, signal.signalId, completedAt);
      } else {
        const superseded = await this.store.supersedeSignal(
          userOpenId,
          signal.signalId,
          completedAt,
          audit,
        );
        if (!superseded) {
          throw new PaperSignalRevalidationError("rejected", "signal_state_changed_during_revalidation");
        }
      }
      throw new PaperSignalRevalidationError("rejected", validation.reasonCode);
    }
    if (
      validation.status !== "valid" ||
      validation.primaryDirection !== signal.direction ||
      validation.multiTimeframe?.status !== "aligned" ||
      validation.multiTimeframe.primaryDirection !== signal.direction ||
      validation.reasonCode !== "multi_timeframe_aligned" ||
      validation.confirmationIntervals.length === 0
    ) {
      throw new PaperSignalRevalidationError("inconclusive", validation.reasonCode);
    }

    return validation;
  }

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
    const signal = await this.store.getSignal(userOpenId, signalId);
    if (!signal || signal.status !== "pending") {
      throw new PaperExecutionError("Signal is missing or no longer pending");
    }
    const validation = await this.revalidateSignal(userOpenId, signal);
    const acceptedAt = this.now();
    if (!Number.isSafeInteger(acceptedAt) || acceptedAt < validation.checkedAt ||
        acceptedAt >= signal.expiresAt ||
        acceptedAt - validation.checkedAt > PAPER_MAX_MARKET_DATA_AGE_MS) {
      throw new PaperSignalRevalidationError("inconclusive", "signal_or_market_data_expired_during_acceptance");
    }
    return this.store.setSignalStatus(userOpenId, signalId, "accepted", acceptedAt, {
      checkedAt: validation.checkedAt,
      digest: validation.digest,
      reasonCode: validation.reasonCode,
      primaryDirection: validation.primaryDirection,
      confirmationIntervals: validation.confirmationIntervals,
      multiTimeframeStatus: validation.multiTimeframe?.status ?? null,
    });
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
    markPrices: Record<string, PaperMarketQuoteStatus>;
  }> {
    const account = await this.store.getAccount(userOpenId);
    if (!account) throw new PaperExecutionError("PAPER account is not initialized");
    const openPositions = await this.store.getOpenPositions(userOpenId);
    const storedOpenNotional = sumPaperDecimals(openPositions.map(position => position.notional));
    const day = utcDate(now);
    const dailyLossForToday = account.dailyLossDate === day ? account.realizedDailyLoss : "0";
    const markSnapshots = await Promise.all([...new Set(openPositions.map(position => position.symbol))].map(async symbol => {
      try {
        const snapshot = await this.futuresProvider.fetchSnapshot(symbol, 5);
        return [symbol, snapshot] as const;
      } catch {
        return [symbol, null] as const;
      }
    }));
    const quoteCheckedAt = this.now();
    const markPrices = Object.fromEntries(markSnapshots.map(([symbol, snapshot]) => [
      symbol,
      inspectMarketQuote(snapshot, symbol, this.futuresProvider.id, quoteCheckedAt),
    ]));
    if (Object.values(markPrices).some(status => status.status !== "fresh")) {
      throw new PaperMarketDataFreshnessError(markPrices);
    }
    const markBySymbol = new Map(markSnapshots.map(([symbol, snapshot]) => [symbol, snapshot!.markPrice] as const));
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
    assertFreshMarketQuote(market, signal.symbol, this.futuresProvider.id, riskNow);
    const snapshot = await this.accountSnapshot(userOpenId, riskNow);
    const nowAfterSnapshot = this.now();
    await assertFreshSignal(nowAfterSnapshot, "during risk evaluation");

    // Revalidate the actual Spot thesis and every higher timeframe after the
    // account/quote snapshot, immediately before deterministic PAPER sizing.
    const revalidation = await this.revalidateSignal(userOpenId, signal);
    const nowAfterRevalidation = this.now();
    await assertFreshSignal(nowAfterRevalidation, "after fresh market revalidation");
    assertFreshMarketQuote(market, signal.symbol, this.futuresProvider.id, nowAfterRevalidation);

    const refreshedMarkPrices: Record<string, PaperMarketQuoteStatus> = Object.fromEntries(Object.entries(snapshot.markPrices).map(([symbol, status]) => {
      const dataAgeMs = status.fetchedAt === null ? null : nowAfterRevalidation - status.fetchedAt;
      if (dataAgeMs === null || dataAgeMs < 0 || dataAgeMs > PAPER_MAX_MARKET_DATA_AGE_MS) {
        return [symbol, { ...status, status: "stale" as const, reasonCode: "quote_stale" as const, dataAgeMs }];
      }
      return [symbol, { ...status, dataAgeMs }];
    }));
    if (Object.values(refreshedMarkPrices).some(status => status.status !== "fresh")) {
      throw new PaperMarketDataFreshnessError(refreshedMarkPrices);
    }

    snapshot.snapshot.snapshotAt = nowAfterRevalidation;
    const result = preparePaperPosition({
      userOpenId, account: snapshot.snapshot, signal, instrument,
      markPrice: market.markPrice, executionPriceSource: market.source,
      instrumentRulesSource: this.rulesProvider.id,
      stopPrice: input.stopPrice, targetPrice: input.targetPrice,
      currentOpenPositions: snapshot.openPositions.length, now: nowAfterRevalidation,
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
      dailyLossDate: utcDate(nowAfterRevalidation),
      expectedSignalCreatedAt: signal.createdAt,
      expectedSignalExpiresAt: signal.expiresAt,
      revalidationAudit: {
        checkedAt: revalidation.checkedAt,
        digest: revalidation.digest,
        reasonCode: revalidation.reasonCode,
        primaryDirection: revalidation.primaryDirection,
        confirmationIntervals: revalidation.confirmationIntervals,
        multiTimeframeStatus: revalidation.multiTimeframe?.status ?? null,
      },
      now: nowAfterRevalidation,
    });
    return { ...result, position };
  }

  async closePosition(userOpenId: string, positionId: number, reason: "manual" | "stop_loss" | "take_profit" = "manual") {
    const [account, position] = await Promise.all([
      this.store.getAccount(userOpenId),
      this.store.getPosition(userOpenId, positionId),
    ]);
    if (!account || !position || position.status !== "open") {
      throw new PaperExecutionError("Open PAPER position was not found");
    }
    const market = await this.futuresProvider.fetchSnapshot(position.symbol, 5);
    const now = this.now();
    assertFreshMarketQuote(market, position.symbol, this.futuresProvider.id, now);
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
    const deferred: Array<{ positionId: number | null; symbol: string; reasonCode: PaperMarketQuoteStatus["reasonCode"] }> = [];
    const quoteStatuses: Record<string, PaperMarketQuoteStatus> = {};

    for (const position of positions) {
      let snapshot: FuturesRawSnapshot;
      try {
        snapshot = await this.futuresProvider.fetchSnapshot(position.symbol, 5);
      } catch {
        const status = inspectMarketQuote(null, position.symbol, this.futuresProvider.id, this.now());
        quoteStatuses[position.symbol] = status;
        deferred.push({ positionId: position.id ?? null, symbol: position.symbol, reasonCode: status.reasonCode });
        continue;
      }

      const status = inspectMarketQuote(snapshot, position.symbol, this.futuresProvider.id, this.now());
      quoteStatuses[position.symbol] = status;
      if (status.status !== "fresh") {
        deferred.push({ positionId: position.id ?? null, symbol: position.symbol, reasonCode: status.reasonCode });
        continue;
      }

      const mark = Number(snapshot.markPrice);
      const stop = Number(position.stopPrice);
      const target = Number(position.targetPrice);
      const reason = position.side === "LONG"
        ? mark <= stop ? "stop_loss" : mark >= target ? "take_profit" : null
        : mark >= stop ? "stop_loss" : mark <= target ? "take_profit" : null;
      if (reason) {
        try {
          closed.push(await this.closePosition(userOpenId, position.id!, reason));
        } catch (error) {
          if (!(error instanceof PaperMarketDataFreshnessError)) throw error;
          const deferredQuote = error.quoteStatuses[position.symbol] ??
            inspectMarketQuote(null, position.symbol, this.futuresProvider.id, this.now());
          quoteStatuses[position.symbol] = deferredQuote;
          deferred.push({ positionId: position.id ?? null, symbol: position.symbol, reasonCode: deferredQuote.reasonCode });
        }
      }
    }

    return {
      checked: positions.length,
      closed,
      deferred,
      quoteStatuses,
      executionMode: "PAPER" as const,
      exchangeOrderSent: false as const,
      executionEligible: false as const,
    };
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
    } catch (error) {
      let markPrices: Record<string, PaperMarketQuoteStatus> | null = null;
      if (error instanceof PaperMarketDataFreshnessError) {
        markPrices = error.quoteStatuses;
      } else {
        markPrices = Object.fromEntries([...new Set(openPositions.map(position => position.symbol))].map(symbol => [
          symbol,
          inspectMarketQuote(null, symbol, this.futuresProvider.id, this.now()),
        ]));
      }
      return {
        account: portfolio.account,
        positions: portfolio.positions,
        signals: portfolio.signals,
        events: portfolio.events,
        equity: null,
        currentOpenNotional,
        markPrices,
        openPositions: openPositions.length,
        markToMarketAvailable: false,
        marketDataWarning: "PAPER_MARKET_DATA_UNAVAILABLE",
        executionMode: "PAPER" as const,
        exchangeOrderSent: false as const,
        executionEligible: false as const,
      };
    }
  }
}
