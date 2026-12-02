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

function requestForStrategy(
  candles: MarketCandle[],
  strategyId: "ema_crossover" | "rsi_mean_reversion" | "macd_momentum" | "breakout" | "donchian_atr",
) {
  const parameters = {
    fastEmaPeriod: strategyId === "ema_crossover" ? 5 : null,
    slowEmaPeriod: strategyId === "ema_crossover" ? 15 : null,
    rsiPeriod: strategyId === "rsi_mean_reversion" ? 14 : null,
    rsiOversoldLevel: strategyId === "rsi_mean_reversion" ? 25 : null,
    rsiOverboughtLevel: strategyId === "rsi_mean_reversion" ? 75 : null,
    macdFastPeriod: strategyId === "macd_momentum" ? 8 : null,
    macdSlowPeriod: strategyId === "macd_momentum" ? 21 : null,
    macdSignalPeriod: strategyId === "macd_momentum" ? 5 : null,
    breakoutLookbackPeriod: strategyId === "breakout" ? 30 : null,
    breakoutBufferBps: strategyId === "breakout" ? 10 : null,
    donchianLookbackPeriod: strategyId === "donchian_atr" ? 20 : null,
    donchianAtrPeriod: strategyId === "donchian_atr" ? 14 : null,
    donchianAtrMultiplierBps: strategyId === "donchian_atr" ? 20_000 : null,
    donchianMinimumStopBps: strategyId === "donchian_atr" ? 150 : null,
    donchianBreakoutBufferBps: strategyId === "donchian_atr" ? 10 : null,
  };
  return {
    spec: {
      version: 1 as const,
      strategyId,
      name: "Bounded strategy hypothesis",
      hypothesis: "A bounded built-in strategy template may describe a repeatable pattern that can be tested on chronological unseen data.",
      entryLogic: "Enter only on the confirmed built-in strategy event after a candle has closed.",
      exitLogic: "Exit only through the deterministic strategy exit, stop-loss or take-profit rules.",
      parameters,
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
    const result = evaluateStrategyDraft(history, requestForStrategy(history, "ema_crossover"), 1_800_000_000_000);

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
    expect(result.acceptancePolicy.version).toBe("strategy-screen-v1.0.0");
    expect(result.acceptancePolicy.checks).toHaveLength(9);
    expect(result.acceptancePolicy.executionEligible).toBe(false);
    expect(result.acceptancePolicy.paperMutationEligible).toBe(false);
    expect(result.acceptancePolicy.promotionEligible).toBe(false);
  });

  it("measures bounded parameter sensitivity for all five strategies only on OOS folds", () => {
    const history = oscillatingCandles(900);
    const cases = [
      { strategyId: "ema_crossover" as const, expectedKey: "fastEmaPeriod" },
      { strategyId: "rsi_mean_reversion" as const, expectedKey: "rsiPeriod" },
      { strategyId: "macd_momentum" as const, expectedKey: "macdFastPeriod" },
      { strategyId: "breakout" as const, expectedKey: "breakoutLookbackPeriod" },
      { strategyId: "donchian_atr" as const, expectedKey: "donchianLookbackPeriod" },
    ];

    for (const testCase of cases) {
      const result = evaluateStrategyDraft(
        history,
        requestForStrategy(history, testCase.strategyId),
        1_800_000_000_000,
      );
      const sensitivity = result.parameterSensitivity;

      expect(sensitivity.executionEligible).toBe(false);
      expect(sensitivity.scenarios.length).toBeGreaterThanOrEqual(2);
      expect(sensitivity.scenarios.length).toBeLessThanOrEqual(6);
      expect(sensitivity.scenarios.every(scenario =>
        scenario.windowCount === 3 &&
        scenario.runIds.length === 3 &&
        Object.keys(scenario.parameterOverrides).length === 1,
      )).toBe(true);
      expect(sensitivity.scenarios.some(scenario => testCase.expectedKey in scenario.parameterOverrides)).toBe(true);
      expect(sensitivity.metrics.medianReturnSpreadPct).toBeGreaterThanOrEqual(0);
      expect(sensitivity.metrics.profitableVariantsPct).toBeGreaterThanOrEqual(0);
      expect(sensitivity.metrics.profitableVariantsPct).toBeLessThanOrEqual(100);
      expect(result.executionEligible).toBe(false);
      expect(result.paperMutationEligible).toBe(false);
      expect(result.promotionEligible).toBe(false);
    }
  });

  it("reproduces Monte Carlo results for the same candle data and specification", () => {
    const history = oscillatingCandles(900);
    const request = requestForStrategy(history, "ema_crossover");
    const first = evaluateStrategyDraft(history, request, 1_800_000_000_000);
    const second = evaluateStrategyDraft(history, request, 1_800_000_000_000);

    expect(second.runId).toBe(first.runId);
    expect(second.monteCarlo).toEqual(first.monteCarlo);
    if (first.monteCarlo.status === "completed") {
      expect(first.monteCarlo.simulations).toBe(1_000);
      expect(first.monteCarlo.sampleTrades).toBe(first.walkForward.metrics.totalValidationTrades);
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
    const result = evaluateStrategyDraft(history, requestForStrategy(history, "ema_crossover"), 1_800_000_000_000);

    expect(result.baseline.totalTrades).toBe(0);
    expect(result.monteCarlo.status).toBe("insufficient_sample");
    expect(result.monteCarlo.finalReturnPct).toEqual({ p05: null, median: null, p95: null });
    expect(result.researchAssessment.status).toBe("insufficient");
  });

  it("rejects insufficient history before attempting any simulation", () => {
    const history = oscillatingCandles(120);
    const request = requestForStrategy(history, "ema_crossover");

    expect(() => evaluateStrategyDraft(history, request, 1_800_000_000_000))
      .toThrow(StrategyFactoryEvaluationInputError);
  });

  it("rejects gaps in the selected historical candle series", () => {
    const history = oscillatingCandles(900);
    history.splice(300, 1);

    expect(() => evaluateStrategyDraft(history, requestForStrategy(history, "ema_crossover"), 1_800_000_000_000))
      .toThrow(StrategyFactoryEvaluationInputError);
  });
});
