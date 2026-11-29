import { describe, expect, it } from "vitest";
import type { MarketCandle, MarketDataSnapshot } from "../../market-data/core/MarketDataTypes";
import { processMarketData } from "../../market-data/core/MarketDataProcessor";
import type { SignalValidationResult } from "@shared/signalValidation";
import {
  applyMultiTimeframeSignalGate,
  evaluateMultiTimeframeSignalGate,
  getHigherConfirmationIntervals,
} from "../core/MultiTimeframeSignalGate";

const NOW = Date.UTC(2026, 10, 24, 20, 0, 0);

function intervalMs(interval: "1h" | "4h"): number {
  return interval === "1h" ? 60 * 60_000 : 4 * 60 * 60_000;
}

function createProcessed(interval: "1h" | "4h", direction: "bullish" | "bearish" | "neutral", fetchedAt = NOW - 1_000, source = "binance-spot") {
  const size = intervalMs(interval);
  const start = NOW - 100 * size;
  const closes = Array.from({ length: 100 }, (_, index) => {
    if (direction === "bullish") return 100 + index * 0.4 + index * index * 0.002;
    if (direction === "bearish") return 180 - index * 0.4 - index * index * 0.002;
    return 100;
  });
  const candles: MarketCandle[] = closes.map((close, index) => {
    const previous = index === 0 ? close : closes[index - 1];
    return {
      openTime: start + index * size,
      closeTime: start + (index + 1) * size - 1,
      open: String(previous),
      high: String(Math.max(previous, close) + 0.2),
      low: String(Math.min(previous, close) - 0.2),
      close: String(close),
      volume: "100",
      quoteVolume: String(close * 100),
      tradeCount: 10,
    };
  });
  const snapshot: MarketDataSnapshot = {
    symbol: "BTCUSDT",
    interval,
    source,
    fetchedAt,
    freshness: "live",
    candles,
  };
  return processMarketData(snapshot, NOW);
}

function validPrimaryValidation(): SignalValidationResult {
  return {
    status: "reviewable",
    candidate: {
      signalId: "a".repeat(24),
      direction: "LONG",
      symbol: "BTCUSDT",
      interval: "15m",
      marketDataSource: "binance-spot",
      thesisCodes: ["close_above_ema20", "ema20_above_ema50", "macd_histogram_positive"],
      marketRunId: "primary-run",
      createdAt: NOW,
      expiresAt: NOW + 300_000,
    },
    checks: [
      { key: "market_data_integrity", state: "passed", reasonCode: "approved_source_and_fresh_data" },
      { key: "agent_consensus", state: "passed", reasonCode: "critic_consensus_confirmed" },
      { key: "directional_evidence", state: "passed", reasonCode: "uptrend_evidence_aligned" },
      { key: "strategy_alignment", state: "passed", reasonCode: "strategy_alignment_confirmed" },
      { key: "technical_risk_gate", state: "passed", reasonCode: "technical_risk_clear" },
      { key: "account_risk_engine", state: "not_connected", reasonCode: "account_risk_engine_not_integrated" },
      { key: "multi_timeframe_alignment", state: "not_connected", reasonCode: "multi_timeframe_not_configured" },
    ],
    rejectedReasonCodes: [],
    warnings: ["Review only."],
    provenance: {
      marketRunId: "primary-run",
      marketDataSource: "binance-spot",
      symbol: "BTCUSDT",
      interval: "15m",
      marketEvidenceDigest: "b".repeat(64),
      validationDigest: "c".repeat(64),
      validatedAt: NOW,
    },
    executionEligible: false,
    requiresSeparateAccountRiskEngine: true,
    manualReviewOnly: true,
  };
}

describe("MultiTimeframeSignalGate", () => {
  it("chooses higher confirmation intervals from the server-owned timeframe ladder", () => {
    expect(getHigherConfirmationIntervals("15m")).toEqual(["1h", "4h"]);
    expect(getHigherConfirmationIntervals("1h")).toEqual(["4h", "1d"]);
    expect(getHigherConfirmationIntervals("1M")).toEqual([]);
  });

  it("confirms a primary LONG only when both higher timeframes have clean bullish evidence", () => {
    const result = evaluateMultiTimeframeSignalGate("LONG", [
      createProcessed("1h", "bullish"),
      createProcessed("4h", "bullish"),
    ], NOW);

    expect(result.status).toBe("aligned");
    expect(result.reasonCode).toBe("multi_timeframe_aligned");
    expect(result.confirmations.map(item => item.direction)).toEqual(["LONG", "LONG"]);
    expect(result.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each(["binance-spot", "okx-spot", "bybit-spot", "kucoin-spot"])(
    "accepts trusted public Spot source %s for higher-timeframe confirmation",
    source => {
      const result = evaluateMultiTimeframeSignalGate("LONG", [
        createProcessed("1h", "bullish", NOW - 1_000, source),
        createProcessed("4h", "bullish", NOW - 1_000, source),
      ], NOW);

      expect(result.status).toBe("aligned");
      expect(result.confirmations.every(item => item.source === source)).toBe(true);
    },
  );

  it("blocks a candidate when either higher timeframe opposes the primary direction", () => {
    const confirmations = [
      createProcessed("1h", "bullish"),
      createProcessed("4h", "bearish"),
    ];
    const gate = evaluateMultiTimeframeSignalGate("LONG", confirmations, NOW);
    const result = applyMultiTimeframeSignalGate(validPrimaryValidation(), gate);

    expect(gate.confirmations.map(item => item.direction)).toEqual(["LONG", "SHORT"]);
    expect(gate.status).toBe("conflict");
    expect(result.status).toBe("rejected");
    expect(result.candidate).toBeNull();
    expect(result.rejectedReasonCodes).toContain("multi_timeframe_conflict");
    expect(result.checks.find(check => check.key === "multi_timeframe_alignment")).toMatchObject({
      state: "failed",
      reasonCode: "multi_timeframe_conflict",
    });
    expect(result.executionEligible).toBe(false);
  });

  it("fails closed for stale, neutral, degraded or missing higher-timeframe evidence", () => {
    const stale = evaluateMultiTimeframeSignalGate("LONG", [
      createProcessed("1h", "bullish", NOW - 31_000),
      createProcessed("4h", "bullish"),
    ], NOW);
    const neutral = evaluateMultiTimeframeSignalGate("LONG", [
      createProcessed("1h", "bullish"),
      createProcessed("4h", "neutral"),
    ], NOW);
    const missing = evaluateMultiTimeframeSignalGate("LONG", [], NOW);

    expect(stale.status).toBe("insufficient");
    expect(stale.confirmations[0].reasonCode).toBe("confirmation_data_untrusted");
    expect(neutral.status).toBe("insufficient");
    expect(missing.status).toBe("insufficient");
  });

  it("only keeps a reviewable candidate after every higher timeframe aligns", () => {
    const primary = validPrimaryValidation();
    const gate = evaluateMultiTimeframeSignalGate("LONG", [
      createProcessed("1h", "bullish"),
      createProcessed("4h", "bullish"),
    ], NOW);
    const result = applyMultiTimeframeSignalGate(primary, gate);

    expect(result.status).toBe("reviewable");
    expect(result.candidate).not.toBeNull();
    expect(result.candidate?.signalId).not.toBe(primary.candidate?.signalId);
    expect(result.checks.find(check => check.key === "multi_timeframe_alignment")).toMatchObject({
      state: "passed",
      reasonCode: "multi_timeframe_aligned",
    });
    expect(result.provenance.validationDigest).not.toBe(primary.provenance.validationDigest);
  });

  it("does not preserve a primary candidate if the higher-timeframe direction is unavailable", () => {
    const gate = evaluateMultiTimeframeSignalGate(null, [
      createProcessed("1h", "bullish"),
      createProcessed("4h", "bullish"),
    ], NOW);
    const result = applyMultiTimeframeSignalGate(validPrimaryValidation(), gate);

    expect(result.status).toBe("inconclusive");
    expect(result.candidate).toBeNull();
    expect(result.rejectedReasonCodes).toContain("multi_timeframe_insufficient");
  });
});
