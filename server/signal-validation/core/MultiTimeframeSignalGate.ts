import { createHash } from "node:crypto";
import { MARKET_EVIDENCE_CODES } from "@shared/marketIntelligence";
import type { SignalCandidate, SignalValidationResult } from "@shared/signalValidation";
import type { MarketInterval } from "../../market-data/core/MarketDataTypes";
import type { ProcessedMarketData } from "../../market-data/core/MarketDataProcessor";
import { signalValidationResultSchema } from "@shared/signalValidation";

type Direction = SignalCandidate["direction"];
type MarketEvidenceCode = (typeof MARKET_EVIDENCE_CODES)[number];

export type MultiTimeframeConfirmation = {
  interval: MarketInterval;
  direction: "LONG" | "SHORT" | "NEUTRAL" | "INSUFFICIENT";
  source: string;
  freshness: "live" | "cached";
  qualityStatus: "ready" | "degraded" | "insufficient";
  dataAgeMs: number | null;
  closedCandleCount: number;
  gapCount: number;
  latestClosedCandleCloseTime: number | null;
  evidenceCodes: MarketEvidenceCode[];
  reasonCode:
    | "confirmation_aligned"
    | "confirmation_opposes_primary"
    | "confirmation_neutral"
    | "confirmation_data_untrusted";
};

export type MultiTimeframeSignalGate = {
  status: "aligned" | "conflict" | "insufficient";
  primaryDirection: Direction | null;
  confirmations: MultiTimeframeConfirmation[];
  reasonCode: "multi_timeframe_aligned" | "multi_timeframe_conflict" | "multi_timeframe_insufficient";
  checkedAt: number;
  digest: string;
};

const INTERVAL_MS: Partial<Record<MarketInterval, number>> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "6h": 21_600_000,
  "8h": 28_800_000,
  "12h": 43_200_000,
  "1d": 86_400_000,
  "3d": 259_200_000,
  "1w": 604_800_000,
  "1M": 31 * 86_400_000,
};

const MAX_SNAPSHOT_AGE_MS = 30_000;
const MIN_CLOSED_CANDLES = 50;
const TRUSTED_PUBLIC_SPOT_SOURCES = new Set([
  "binance-spot",
  "okx-spot",
  "bybit-spot",
  "kucoin-spot",
]);
const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function getHigherConfirmationIntervals(interval: MarketInterval): MarketInterval[] {
  switch (interval) {
    case "1m": return ["5m", "15m"];
    case "3m": return ["15m", "1h"];
    case "5m": return ["15m", "1h"];
    case "15m": return ["1h", "4h"];
    case "30m": return ["1h", "4h"];
    case "1h": return ["4h", "1d"];
    case "2h": return ["1d", "1w"];
    case "4h": return ["1d", "1w"];
    case "6h": return ["1d", "1w"];
    case "8h": return ["1d", "1w"];
    case "12h": return ["1d", "1w"];
    case "1d": return ["1w", "1M"];
    case "3d": return ["1w", "1M"];
    case "1w": return ["1M"];
    case "1M": return [];
  }
  return [];
}

function inspectConfirmation(
  processed: ProcessedMarketData,
  primaryDirection: Direction | null,
  now: number,
): MultiTimeframeConfirmation {
  const intervalDuration = INTERVAL_MS[processed.interval];
  const closedCandles = processed.candles.filter(candle => candle.closeTime < processed.processedAt);
  const latestCandle = closedCandles.at(-1);
  const latestIndicators = processed.indicators.at(-1);
  const dataAgeMs = now - processed.fetchedAt;

  const trustworthy = intervalDuration !== undefined &&
    TRUSTED_PUBLIC_SPOT_SOURCES.has(processed.source) &&
    (processed.freshness === "live" || processed.freshness === "cached") &&
    Number.isSafeInteger(processed.fetchedAt) && processed.fetchedAt <= now &&
    Number.isSafeInteger(processed.processedAt) &&
    processed.processedAt >= processed.fetchedAt && processed.processedAt <= now &&
    dataAgeMs >= 0 && dataAgeMs <= MAX_SNAPSHOT_AGE_MS &&
    processed.quality.status === "ready" &&
    processed.quality.gapCount === 0 &&
    processed.quality.closedCandleCount >= MIN_CLOSED_CANDLES &&
    latestCandle !== undefined &&
    Number.isSafeInteger(latestCandle.openTime) &&
    Number.isSafeInteger(latestCandle.closeTime) &&
    latestCandle.closeTime < processed.processedAt &&
    now - latestCandle.closeTime <= (intervalDuration ?? 0) * 2 &&
    latestIndicators !== undefined &&
    latestIndicators.openTime === latestCandle.openTime &&
    latestIndicators.closeTime === latestCandle.closeTime &&
    latestIndicators.ema20 !== null && Number.isFinite(latestIndicators.ema20) &&
    latestIndicators.ema50 !== null && Number.isFinite(latestIndicators.ema50) &&
    latestIndicators.macdHistogram !== null && Number.isFinite(latestIndicators.macdHistogram);

  if (!trustworthy || !latestCandle || !latestIndicators) {
    return {
      interval: processed.interval,
      direction: "INSUFFICIENT",
      source: processed.source,
      freshness: processed.freshness,
      qualityStatus: processed.quality.status,
      dataAgeMs: Number.isFinite(dataAgeMs) ? dataAgeMs : null,
      closedCandleCount: processed.quality.closedCandleCount,
      gapCount: processed.quality.gapCount,
      latestClosedCandleCloseTime: latestCandle?.closeTime ?? null,
      evidenceCodes: [],
      reasonCode: "confirmation_data_untrusted",
    };
  }

  const ema20 = latestIndicators.ema20;
  const ema50 = latestIndicators.ema50;
  const macdHistogram = latestIndicators.macdHistogram;
  if (ema20 === null || ema50 === null || macdHistogram === null ||
      !Number.isFinite(ema20) || !Number.isFinite(ema50) || !Number.isFinite(macdHistogram)) {
    return {
      interval: processed.interval,
      direction: "INSUFFICIENT",
      source: processed.source,
      freshness: processed.freshness,
      qualityStatus: processed.quality.status,
      dataAgeMs: Number.isFinite(dataAgeMs) ? dataAgeMs : null,
      closedCandleCount: processed.quality.closedCandleCount,
      gapCount: processed.quality.gapCount,
      latestClosedCandleCloseTime: latestCandle.closeTime,
      evidenceCodes: [],
      reasonCode: "confirmation_data_untrusted",
    };
  }

  const close = Number(latestCandle.close);
  const evidenceCodes: MarketEvidenceCode[] = [];
  if (close > ema20) evidenceCodes.push("close_above_ema20");
  else if (close < ema20) evidenceCodes.push("close_below_ema20");

  if (ema20 > ema50) evidenceCodes.push("ema20_above_ema50");
  else if (ema20 < ema50) evidenceCodes.push("ema20_below_ema50");

  if (macdHistogram > 0) evidenceCodes.push("macd_histogram_positive");
  else if (macdHistogram < 0) evidenceCodes.push("macd_histogram_negative");

  const bullish = close > ema20 && ema20 > ema50 && macdHistogram > 0;
  const bearish = close < ema20 && ema20 < ema50 && macdHistogram < 0;
  const direction = bullish ? "LONG" as const : bearish ? "SHORT" as const : "NEUTRAL" as const;

  return {
    interval: processed.interval,
    direction,
    source: processed.source,
    freshness: processed.freshness,
    qualityStatus: processed.quality.status,
    dataAgeMs,
    closedCandleCount: processed.quality.closedCandleCount,
    gapCount: processed.quality.gapCount,
    latestClosedCandleCloseTime: latestCandle.closeTime,
    evidenceCodes,
    reasonCode: direction === "NEUTRAL"
      ? "confirmation_neutral"
      : primaryDirection !== null && direction !== primaryDirection
        ? "confirmation_opposes_primary"
        : "confirmation_aligned",
  };
}

export function evaluateMultiTimeframeSignalGate(
  primaryDirection: Direction | null,
  confirmations: ProcessedMarketData[],
  now = Date.now(),
): MultiTimeframeSignalGate {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new Error("Multi-timeframe validation clock must be a valid timestamp");
  }

  const results = confirmations.map(item => inspectConfirmation(item, primaryDirection, now));
  const hasOpposingDirection = results.some(item =>
    item.direction !== "INSUFFICIENT" &&
    item.direction !== "NEUTRAL" &&
    primaryDirection !== null &&
    item.direction !== primaryDirection,
  );
  const hasInsufficient = primaryDirection === null ||
    results.length === 0 ||
    results.some(item => item.direction === "INSUFFICIENT" || item.direction === "NEUTRAL");

  const status: MultiTimeframeSignalGate["status"] = hasOpposingDirection
    ? "conflict"
    : hasInsufficient
      ? "insufficient"
      : "aligned";
  const reasonCode = status === "aligned"
    ? "multi_timeframe_aligned" as const
    : status === "conflict"
      ? "multi_timeframe_conflict" as const
      : "multi_timeframe_insufficient" as const;

  const gate = {
    status,
    primaryDirection,
    confirmations: results,
    reasonCode,
    checkedAt: now,
  };
  return { ...gate, digest: sha256(gate) };
}

export function applyMultiTimeframeSignalGate(
  validation: SignalValidationResult,
  gate: MultiTimeframeSignalGate,
): SignalValidationResult {
  const state = gate.status === "aligned"
    ? "passed" as const
    : gate.status === "conflict"
      ? "failed" as const
      : "inconclusive" as const;

  const checks = validation.checks.map(check => check.key === "multi_timeframe_alignment"
    ? { key: check.key, state, reasonCode: gate.reasonCode }
    : check);
  const candidate = validation.status === "reviewable" &&
    validation.candidate !== null &&
    gate.status === "aligned"
    ? {
        ...validation.candidate,
        signalId: sha256({
          primarySignalId: validation.candidate.signalId,
          multiTimeframeDigest: gate.digest,
        }).slice(0, 24),
      }
    : null;

  const status = validation.status !== "reviewable"
    ? validation.status
    : gate.status === "aligned"
      ? "reviewable" as const
      : gate.status === "conflict"
        ? "rejected" as const
        : "inconclusive" as const;

  const rejectedReasonCodes = [...new Set([
    ...validation.rejectedReasonCodes,
    ...(gate.status === "aligned" ? [] : [gate.reasonCode]),
  ])];
  const warnings = [
    ...validation.warnings,
    gate.status === "aligned"
      ? "Higher timeframes independently confirm the primary timeframe direction."
      : gate.status === "conflict"
        ? "A higher timeframe conflicts with the primary direction; the signal candidate was blocked."
        : "Higher-timeframe evidence is incomplete or neutral; the signal candidate was not forwarded.",
  ];

  const validationPayload = {
    status,
    candidate,
    checks,
    rejectedReasonCodes,
    warnings,
    primaryValidationDigest: validation.provenance.validationDigest,
    multiTimeframeDigest: gate.digest,
    executionEligible: false,
    requiresSeparateAccountRiskEngine: true,
    manualReviewOnly: true,
  };
  const result = {
    ...validation,
    status,
    candidate,
    checks,
    rejectedReasonCodes,
    warnings,
    provenance: {
      ...validation.provenance,
      validationDigest: sha256(validationPayload),
    },
    executionEligible: false as const,
    requiresSeparateAccountRiskEngine: true as const,
    manualReviewOnly: true as const,
  };
  return signalValidationResultSchema.parse(result);
}
