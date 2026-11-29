import { describe, expect, it } from "vitest";
import type { MarketCandle } from "../../market-data/core/MarketDataTypes";
import {
  evaluateStrategyDraft,
  StrategyFactoryEvaluationInputError,
} from "../core/StrategyFactoryEvaluationEngine";

function candlesFromCloses(closes: number[]): MarketCandle[] {
  const start = 1_700_000_000_000;
  return closes.map((close, index) => {
    const previous = index === 0 ? close : closes[index - 1];
    return {
      openTime: start + index * 60_000,
      closeTime: start + index * 60_000 + 59_999,
      open: String(previous),
      high: String(Math.max(previous, close) + 0.8),
      low: String(Math.min(previous, close) - 0.8),
      close: String(close),
      volume: "100",
      quoteVolume: String(close * 100),
      tradeCount: 10,
    };
  });
}

function requestFor(candles: MarketCandle[]) {
  return {
    spec: {
      version: 1 as const,
      strategyId: "ema_crossover" as const,
      name: "EMA cycle hypothesis",
      hypothesis: "A fast and slow EMA crossover may identify repeated directional transitions in a cyclic market.",
      entryLogic: "Enter on a confirmed fast EMA crossover after the previous candle closes.",
      exitLogic: "Exit on the opposite crossover or the configured deterministic stop or target.",
      parameters: {
        fastEmaPeriod: 5, slowEmaPeriod: 15,
        rsiPeriod: null, rsiOversoldLevel: null, rsiOverboughtLevel: null,
        macdFastPeriod: null, macdSlowPeriod: null, macdSignalPeriod: null,
        breakoutLookbackPeriod: null, breakoutBufferBps: null,
      },
    },
    execution: {
      symbol: "btcusdt",
      interval: "1m",
      startTime: candles[0].openTime,
      endTime: candles[candles.length - 1].closeTime,
      startingCapital: 10_000,
      riskBps: 100,
      stopLossBps: 5_000,
      takeProfitBps: 5_000,
      feeBps: 5,
      slippageBps: 5,
      allowShort: true,
    },
    walkForward: {
      trainingCandles: 60,
      validationCandles: 100,
      stepCandles: 100,
      windowCount: 3,
    },
  };
}

function oscillatingCandles(count: number): MarketCandle[] {
  const closes = Array.from({ length: count }, (_, index) =>
    100 + Math.sin(index / 10) * 7 + Math.sin(index / 3.5) * 0.7 + index * 0.002,
  );
  return candlesFromCloses(closes);
}

describe("StrategyFactoryEvaluationEngine", () => {
  it("combines baseline, non-overlapping OOS folds, benchmark and cost sensitivity without execution authority", () => {
    const history = oscillatingCandles(900);
    const result = evaluateStrategyDraft(history, requestFor(history), 1_800_000_000_000);

    expect(result.strategy).toBe("ema_crossover");
    expect(result.baseline.runId).toMatch(/^[a-f0-9]{24}$/);
    expect(result.dataDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.walkForward.windows).toHaveLength(3);
    const totalOutOfSampleTrades = result.walkForward.metrics.totalValidationTrades;
    const capturedOutOfSampleReturns = result.walkForward.windows.reduce(
      (sum, window) => sum + window.validation.tradeReturnsPct.length,
      0,
    );
    expect(capturedOutOfSampleReturns).toBe(totalOutOfSampleTrades);
    expect(result.costSensitivity.scenarios[0].medianOutOfSampleReturnPct)
      .toBe(result.walkForward.metrics.medianValidationReturnPct);
    expect(result.costSensitivity.scenarios[0].totalOutOfSampleTrades).toBe(totalOutOfSampleTrades);
    expect(result.costSensitivity.scenarios.every(item =>
      Number.isFinite(item.medianOutOfSampleReturnPct) &&
      Number.isFinite(item.worstOutOfSampleDrawdownPct) &&
      Number.isInteger(item.totalOutOfSampleTrades),
    )).toBe(true);
    expect(result.walkForward.executionEligible).toBe(false);
    expect(result.benchmark.executionEligible).toBe(false);
    expect(result.costSensitivity.scenarios.map(item => item.multiplier)).toEqual([1, 1.5, 2]);
    expect(result.costSensitivity.scenarios[2].feeBps).toBe(10);
    expect(result.costSensitivity.scenarios[2].slippageBps).toBe(10);
    expect(result.executionEligible).toBe(false);
    expect(result.paperMutationEligible).toBe(false);
    expect(result.promotionEligible).toBe(false);
  });

  it("reproduces Monte Carlo results for the same candle data and specification", () => {
    const history = oscillatingCandles(900);
    const request = requestFor(history);
    const first = evaluateStrategyDraft(history, request, 1_800_000_000_000);
    const second = evaluateStrategyDraft(history, request, 1_800_000_000_000);

    expect(second.runId).toBe(first.runId);
    expect(second.monteCarlo).toEqual(first.monteCarlo);
    if (first.monteCarlo.status === "completed") {
      expect(first.monteCarlo.simulations).toBe(1_000);
      expect(first.monteCarlo.sampleTrades).toBe(totalOutOfSampleTrades);
      expect(first.monteCarlo.sampleTrades).toBeGreaterThanOrEqual(10);
      expect(first.monteCarlo.finalReturnPct.p05).not.toBeNull();
      expect(first.monteCarlo.maxDrawdownPct.p95).not.toBeNull();
      expect(first.monteCarlo.probabilityOfLossPct).toBeGreaterThanOrEqual(0);
      expect(first.monteCarlo.probabilityOfLossPct).toBeLessThanOrEqual(100);
    } else {
      expect(first.monteCarlo.status).toBe("insufficient_sample");
    }
  });

  it("returns an explicit insufficient-sample status when no trades are observed", () => {
    const history = candlesFromCloses(Array.from({ length: 400 }, () => 100));
    const result = evaluateStrategyDraft(history, requestFor(history), 1_800_000_000_000);

    expect(result.baseline.totalTrades).toBe(0);
    expect(result.monteCarlo.status).toBe("insufficient_sample");
    expect(result.monteCarlo.finalReturnPct).toEqual({ p05: null, median: null, p95: null });
    expect(result.researchAssessment.status).toBe("insufficient");
  });

  it("rejects insufficient history before attempting any simulation", () => {
    const history = oscillatingCandles(120);
    const request = requestFor(history);

    expect(() => evaluateStrategyDraft(history, request, 1_800_000_000_000))
      .toThrow(StrategyFactoryEvaluationInputError);
  });

  it("rejects gaps in the selected historical candle series", () => {
    const history = oscillatingCandles(900);
    history.splice(300, 1);

    expect(() => evaluateStrategyDraft(history, requestFor(history), 1_800_000_000_000))
      .toThrow(StrategyFactoryEvaluationInputError);
  });
});
