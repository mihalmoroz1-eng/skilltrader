import { createHash } from "node:crypto";
import type { PaperSignalRecord } from "./PaperExecutionEngine";
import type { MarketDataSnapshot, MarketInterval } from "../../market-data/core/MarketDataTypes";
import { isMarketInterval } from "../../market-data/core/MarketDataTypes";
import { processMarketData, type ProcessedMarketData } from "../../market-data/core/MarketDataProcessor";
import {
  evaluateMultiTimeframeSignalGate,
  getHigherConfirmationIntervals,
  type MultiTimeframeSignalGate,
} from "../../signal-validation/core/MultiTimeframeSignalGate";

export const PAPER_SIGNAL_MARKET_DATA_SOURCES = [
  "binance-spot",
  "okx-spot",
  "bybit-spot",
  "kucoin-spot",
] as const;
export type PaperSignalMarketDataSource = (typeof PAPER_SIGNAL_MARKET_DATA_SOURCES)[number];

const MAX_DATA_AGE_MS = 30_000;
const MIN_CLOSED_CANDLES = 50;

const INTERVAL_MS: Partial<Record<MarketInterval, number>> = {
  "1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000,
  "30m": 1_800_000, "1h": 3_600_000, "2h": 7_200_000,
  "4h": 14_400_000, "6h": 21_600_000, "8h": 28_800_000,
  "12h": 43_200_000, "1d": 86_400_000, "3d": 259_200_000,
  "1w": 604_800_000, "1M": 31 * 86_400_000,
};

export type PaperSignalRevalidationStatus = "valid" | "rejected" | "inconclusive";
export type PaperSignalRevalidationReason =
  | "signal_expired"
  | "unsupported_market_source"
  | "unsupported_interval"
  | "market_data_unavailable"
  | "primary_data_untrusted"
  | "risk_gate_blocked"
  | "primary_thesis_changed"
  | "multi_timeframe_conflict"
  | "multi_timeframe_insufficient"
  | "multi_timeframe_aligned";

export type PaperSignalRevalidationResult = {
  status: PaperSignalRevalidationStatus;
  reasonCode: PaperSignalRevalidationReason;
  checkedAt: number;
  digest: string;
  primaryDirection: "LONG" | "SHORT" | "NEUTRAL" | "INSUFFICIENT";
  confirmationIntervals: string[];
  multiTimeframe: MultiTimeframeSignalGate | null;
};

export interface PaperSignalMarketDataProvider {
  getCandles(
    source: PaperSignalMarketDataSource,
    symbol: string,
    interval: MarketInterval,
    limit?: number,
  ): Promise<MarketDataSnapshot>;
}

export interface PaperSignalRevalidator {
  revalidate(signal: PaperSignalRecord): Promise<PaperSignalRevalidationResult>;
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function result(
  status: PaperSignalRevalidationStatus,
  reasonCode: PaperSignalRevalidationReason,
  checkedAt: number,
  details: {
    primaryDirection?: PaperSignalRevalidationResult["primaryDirection"];
    confirmationIntervals?: string[];
    multiTimeframe?: MultiTimeframeSignalGate | null;
    evidence?: unknown;
  } = {},
): PaperSignalRevalidationResult {
  return {
    status,
    reasonCode,
    checkedAt,
    digest: digest({
      status,
      reasonCode,
      checkedAt,
      primaryDirection: details.primaryDirection ?? "INSUFFICIENT",
      confirmationIntervals: details.confirmationIntervals ?? [],
      multiTimeframe: details.multiTimeframe ?? null,
      evidence: details.evidence ?? null,
    }),
    primaryDirection: details.primaryDirection ?? "INSUFFICIENT",
    confirmationIntervals: details.confirmationIntervals ?? [],
    multiTimeframe: details.multiTimeframe ?? null,
  };
}

function latestClosedIndicator(
  processed: ProcessedMarketData,
): ProcessedMarketData["indicators"][number] | null {
  const latestClosedCandle = processed.candles
    .filter(candle => candle.closeTime < processed.processedAt)
    .at(-1);
  if (!latestClosedCandle) return null;
  return processed.indicators
    .filter(indicator =>
      indicator.openTime === latestClosedCandle.openTime &&
      indicator.closeTime === latestClosedCandle.closeTime,
    )
    .at(-1) ?? null;
}

function inspectProcessedSnapshot(
  snapshot: MarketDataSnapshot,
  expectedSymbol: string,
  expectedInterval: MarketInterval,
  expectedSource: PaperSignalMarketDataSource,
  checkedAt: number,
): ProcessedMarketData | null {
  if (
    snapshot.symbol !== expectedSymbol ||
    snapshot.interval !== expectedInterval ||
    snapshot.source !== expectedSource ||
    (snapshot.freshness !== "live" && snapshot.freshness !== "cached") ||
    !Number.isSafeInteger(snapshot.fetchedAt) ||
    snapshot.fetchedAt < 0 ||
    snapshot.fetchedAt > checkedAt ||
    checkedAt - snapshot.fetchedAt > MAX_DATA_AGE_MS
  ) {
    return null;
  }

  const processed = processMarketData(snapshot, checkedAt);
  const intervalDuration = INTERVAL_MS[expectedInterval];
  const closedCandles = processed.candles.filter(candle => candle.closeTime < checkedAt);
  const latestCandle = closedCandles.at(-1);
  const latestIndicator = latestClosedIndicator(processed);

  if (
    intervalDuration === undefined ||
    processed.processedAt !== checkedAt ||
    processed.quality.status !== "ready" ||
    processed.quality.gapCount !== 0 ||
    processed.quality.closedCandleCount < MIN_CLOSED_CANDLES ||
    processed.quality.incompleteCandleCount > 1 ||
    !latestCandle ||
    !latestIndicator ||
    latestIndicator.openTime !== latestCandle.openTime ||
    latestIndicator.closeTime !== latestCandle.closeTime ||
    checkedAt - latestCandle.closeTime > intervalDuration * 2
  ) {
    return null;
  }

  return processed;
}

function readPrimaryEvidence(processed: ProcessedMarketData): {
  direction: "LONG" | "SHORT" | "NEUTRAL";
  riskBlocked: boolean;
  evidenceCodes: string[];
  latestCloseTime: number;
} | null {
  const candle = processed.candles.filter(item => item.closeTime < processed.processedAt).at(-1);
  const indicators = latestClosedIndicator(processed);
  if (!candle || !indicators) return null;

  const close = Number(candle.close);
  const ema20 = indicators.ema20;
  const ema50 = indicators.ema50;
  const rsi14 = indicators.rsi14;
  const macdLine = indicators.macdLine;
  const macdSignal = indicators.macdSignal;
  const macdHistogram = indicators.macdHistogram;
  const atr14 = indicators.atr14;

  const values = [close, ema20, ema50, rsi14, macdLine, macdSignal, macdHistogram, atr14];
  if (values.some(value => value === null || value === undefined || !Number.isFinite(value))) {
    return null;
  }
  if (close <= 0 || (ema20 as number) <= 0 || (atr14 as number) < 0) return null;

  const bullish = close > (ema20 as number) &&
    (ema20 as number) > (ema50 as number) &&
    (macdHistogram as number) > 0;
  const bearish = close < (ema20 as number) &&
    (ema20 as number) < (ema50 as number) &&
    (macdHistogram as number) < 0;
  const direction = bullish ? "LONG" as const : bearish ? "SHORT" as const : "NEUTRAL" as const;

  const atrToClosePercent = (atr14 as number) / close * 100;
  const priceExtensionPercent = Math.abs((close - (ema20 as number)) / (ema20 as number)) * 100;
  const indicatorDisagreement =
    ((ema20 as number) > (ema50 as number) && (macdHistogram as number) < 0) ||
    ((ema20 as number) < (ema50 as number) && (macdHistogram as number) > 0) ||
    ((macdLine as number) > (macdSignal as number) && (macdHistogram as number) < 0) ||
    ((macdLine as number) < (macdSignal as number) && (macdHistogram as number) > 0);
  const riskBlocked = atrToClosePercent > 2 ||
    (rsi14 as number) >= 70 ||
    (rsi14 as number) <= 30 ||
    priceExtensionPercent >= 1.5 ||
    indicatorDisagreement;

  const evidenceCodes = direction === "LONG"
    ? ["close_above_ema20", "ema20_above_ema50", "macd_histogram_positive", "trend_structure_up"]
    : direction === "SHORT"
      ? ["close_below_ema20", "ema20_below_ema50", "macd_histogram_negative", "trend_structure_down"]
      : [];

  return {
    direction,
    riskBlocked,
    evidenceCodes,
    latestCloseTime: candle.closeTime,
  };
}

export class PublicSpotPaperSignalRevalidator implements PaperSignalRevalidator {
  constructor(
    private readonly marketData: PaperSignalMarketDataProvider,
    private readonly now: () => number = Date.now,
  ) {}

  async revalidate(signal: PaperSignalRecord): Promise<PaperSignalRevalidationResult> {
    const requestStartedAt = this.now();
    if (!Number.isSafeInteger(requestStartedAt) || requestStartedAt < 0) {
      return result("inconclusive", "market_data_unavailable", 0);
    }
    if (!Number.isSafeInteger(signal.createdAt) || !Number.isSafeInteger(signal.expiresAt) ||
        signal.createdAt < 0 || signal.expiresAt <= signal.createdAt ||
        requestStartedAt < signal.createdAt || requestStartedAt >= signal.expiresAt) {
      return result("rejected", "signal_expired", requestStartedAt);
    }
    if (!(PAPER_SIGNAL_MARKET_DATA_SOURCES as readonly string[]).includes(signal.marketDataSource)) {
      return result("rejected", "unsupported_market_source", requestStartedAt);
    }
    if (!isMarketInterval(signal.interval)) {
      return result("rejected", "unsupported_interval", requestStartedAt);
    }

    const interval = signal.interval as MarketInterval;
    const confirmationIntervals = getHigherConfirmationIntervals(interval);
    if (confirmationIntervals.length === 0) {
      return result("inconclusive", "multi_timeframe_insufficient", requestStartedAt, {
        confirmationIntervals,
      });
    }

    try {
      const source = signal.marketDataSource as PaperSignalMarketDataSource;
      const primarySnapshot = await this.marketData.getCandles(source, signal.symbol, interval, 100);
      const primaryCheckedAt = this.now();
      if (!Number.isSafeInteger(primaryCheckedAt) || primaryCheckedAt < requestStartedAt || primaryCheckedAt < 0) {
        return result("inconclusive", "market_data_unavailable", requestStartedAt, {
          confirmationIntervals,
        });
      }
      if (primaryCheckedAt >= signal.expiresAt) {
        return result("rejected", "signal_expired", primaryCheckedAt, { confirmationIntervals });
      }

      const initialPrimary = inspectProcessedSnapshot(
        primarySnapshot,
        signal.symbol,
        interval,
        source,
        primaryCheckedAt,
      );
      if (!initialPrimary) {
        return result("inconclusive", "primary_data_untrusted", primaryCheckedAt, {
          confirmationIntervals,
        });
      }
      const initialEvidence = readPrimaryEvidence(initialPrimary);
      if (!initialEvidence) {
        return result("inconclusive", "primary_data_untrusted", primaryCheckedAt, {
          confirmationIntervals,
          evidence: initialPrimary.quality,
        });
      }
      if (initialEvidence.riskBlocked) {
        return result("rejected", "risk_gate_blocked", primaryCheckedAt, {
          primaryDirection: initialEvidence.direction,
          confirmationIntervals,
          evidence: initialEvidence,
        });
      }
      if (initialEvidence.direction !== signal.direction ||
          signal.thesisCodes.length < 3 ||
          initialEvidence.evidenceCodes.some(code => !signal.thesisCodes.includes(code))) {
        return result("rejected", "primary_thesis_changed", primaryCheckedAt, {
          primaryDirection: initialEvidence.direction,
          confirmationIntervals,
          evidence: initialEvidence,
        });
      }

      const confirmationSnapshots = await Promise.all(
        confirmationIntervals.map(item => this.marketData.getCandles(source, signal.symbol, item, 100)),
      );
      // Validate every snapshot against a timestamp captured after all network
      // responses; otherwise a slow confirmation request could reuse stale data.
      const checkedAt = this.now();
      if (!Number.isSafeInteger(checkedAt) || checkedAt < primaryCheckedAt || checkedAt < 0) {
        return result("inconclusive", "market_data_unavailable", primaryCheckedAt, {
          confirmationIntervals,
        });
      }
      if (checkedAt >= signal.expiresAt) {
        return result("rejected", "signal_expired", checkedAt, { confirmationIntervals });
      }

      const primaryProcessed = inspectProcessedSnapshot(
        primarySnapshot,
        signal.symbol,
        interval,
        source,
        checkedAt,
      );
      if (!primaryProcessed) {
        return result("inconclusive", "primary_data_untrusted", checkedAt, {
          confirmationIntervals,
        });
      }
      const primaryEvidence = readPrimaryEvidence(primaryProcessed);
      if (!primaryEvidence) {
        return result("inconclusive", "primary_data_untrusted", checkedAt, {
          confirmationIntervals,
          evidence: primaryProcessed.quality,
        });
      }
      if (primaryEvidence.riskBlocked) {
        return result("rejected", "risk_gate_blocked", checkedAt, {
          primaryDirection: primaryEvidence.direction,
          confirmationIntervals,
          evidence: primaryEvidence,
        });
      }
      if (primaryEvidence.direction !== signal.direction ||
          signal.thesisCodes.length < 3 ||
          primaryEvidence.evidenceCodes.some(code => !signal.thesisCodes.includes(code))) {
        return result("rejected", "primary_thesis_changed", checkedAt, {
          primaryDirection: primaryEvidence.direction,
          confirmationIntervals,
          evidence: primaryEvidence,
        });
      }

      const confirmationProcessed = confirmationSnapshots.map((snapshot, index) =>
        inspectProcessedSnapshot(snapshot, signal.symbol, confirmationIntervals[index], source, checkedAt),
      );
      if (confirmationProcessed.some(item => item === null)) {
        return result("inconclusive", "multi_timeframe_insufficient", checkedAt, {
          primaryDirection: primaryEvidence.direction,
          confirmationIntervals,
          evidence: primaryEvidence,
        });
      }

      const multiTimeframe = evaluateMultiTimeframeSignalGate(
        signal.direction,
        confirmationProcessed as ProcessedMarketData[],
        checkedAt,
      );
      if (multiTimeframe.status === "conflict") {
        return result("rejected", "multi_timeframe_conflict", checkedAt, {
          primaryDirection: primaryEvidence.direction,
          confirmationIntervals,
          multiTimeframe,
          evidence: primaryEvidence,
        });
      }
      if (multiTimeframe.status !== "aligned") {
        return result("inconclusive", "multi_timeframe_insufficient", checkedAt, {
          primaryDirection: primaryEvidence.direction,
          confirmationIntervals,
          multiTimeframe,
          evidence: primaryEvidence,
        });
      }

      return result("valid", "multi_timeframe_aligned", checkedAt, {
        primaryDirection: primaryEvidence.direction,
        confirmationIntervals,
        multiTimeframe,
        evidence: {
          primary: primaryEvidence,
          primaryProcessedAt: primaryProcessed.processedAt,
          primaryFetchedAt: primaryProcessed.fetchedAt,
        },
      });
    } catch {
      return result("inconclusive", "market_data_unavailable", requestStartedAt, {
        confirmationIntervals,
      });
    }
  }
}
