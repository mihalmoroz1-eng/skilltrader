import { describe, expect, it } from "vitest";
import { compileStrategySpec } from "../core/StrategySpecCompiler";

const execution = {
  symbol: "btcusdt",
  interval: "1h",
  startTime: 1_700_000_000_000,
  endTime: 1_700_086_400_000,
  startingCapital: 10_000,
  riskBps: 50,
  stopLossBps: 200,
  takeProfitBps: 400,
  feeBps: 10,
  slippageBps: 5,
  allowShort: false,
};

const emptyParameters = {
  fastEmaPeriod: null,
  slowEmaPeriod: null,
  rsiPeriod: null,
  rsiOversoldLevel: null,
  rsiOverboughtLevel: null,
  macdFastPeriod: null,
  macdSlowPeriod: null,
  macdSignalPeriod: null,
  breakoutLookbackPeriod: null,
  breakoutBufferBps: null,
  donchianLookbackPeriod: null,
  donchianAtrPeriod: null,
  donchianAtrMultiplierBps: null,
  donchianMinimumStopBps: null,
  donchianBreakoutBufferBps: null,
};

function spec(
  strategyId: "ema_crossover" | "rsi_mean_reversion" | "macd_momentum" | "breakout" | "donchian_atr",
  parameters: Partial<typeof emptyParameters>,
) {
  return {
    version: 1 as const,
    strategyId,
    name: "Bounded test strategy",
    hypothesis: "A testable market hypothesis based on a supported deterministic template.",
    entryLogic: "Use the selected template entry event after a candle has closed.",
    exitLogic: "Use configured stop, target and deterministic strategy exit conditions.",
    parameters: { ...emptyParameters, ...parameters },
  };
}

describe("StrategySpecCompiler", () => {
  it("compiles EMA specifications into the canonical backtest request", () => {
    const result = compileStrategySpec(spec("ema_crossover", {
      fastEmaPeriod: 12, slowEmaPeriod: 48,
    }), execution);

    expect(result).toMatchObject({
      symbol: "BTCUSDT",
      interval: "1h",
      strategy: "ema_crossover",
      fastEmaPeriod: 12,
      slowEmaPeriod: 48,
      allowShort: false,
    });
  });

  it("compiles all currently supported templates without introducing custom code", () => {
    const cases = [
      {
        strategyId: "rsi_mean_reversion" as const,
        parameters: { rsiPeriod: 14, rsiOversoldLevel: 25, rsiOverboughtLevel: 75 },
        expected: { strategy: "rsi_mean_reversion", rsiPeriod: 14, rsiOversoldLevel: 25, rsiOverboughtLevel: 75 },
      },
      {
        strategyId: "macd_momentum" as const,
        parameters: { macdFastPeriod: 8, macdSlowPeriod: 21, macdSignalPeriod: 5 },
        expected: { strategy: "macd_momentum", macdFastPeriod: 8, macdSlowPeriod: 21, macdSignalPeriod: 5 },
      },
      {
        strategyId: "breakout" as const,
        parameters: { breakoutLookbackPeriod: 30, breakoutBufferBps: 12 },
        expected: { strategy: "breakout", breakoutLookbackPeriod: 30, breakoutBufferBps: 12 },
      },
      {
        strategyId: "donchian_atr" as const,
        parameters: {
          donchianLookbackPeriod: 20, donchianAtrPeriod: 14, donchianAtrMultiplierBps: 20_000,
          donchianMinimumStopBps: 150, donchianBreakoutBufferBps: 10,
        },
        expected: {
          strategy: "donchian_atr", donchianLookbackPeriod: 20, donchianAtrPeriod: 14,
          donchianAtrMultiplierBps: 20_000, donchianMinimumStopBps: 150, donchianBreakoutBufferBps: 10,
        },
      },
    ];

    for (const entry of cases) {
      expect(compileStrategySpec(spec(entry.strategyId, entry.parameters), execution)).toMatchObject(entry.expected);
    }
  });

  it("rejects parameters that do not belong to the selected template", () => {
    expect(() => compileStrategySpec(spec("ema_crossover", {
      fastEmaPeriod: 12,
      slowEmaPeriod: 48,
      macdFastPeriod: 8,
    }), execution)).toThrow();
  });

  it("rejects unsafe or inconsistent parameters and unknown spec properties", () => {
    expect(() => compileStrategySpec(spec("ema_crossover", {
      fastEmaPeriod: 48, slowEmaPeriod: 12,
    }), execution)).toThrow();

    const malicious = {
      ...spec("ema_crossover", { fastEmaPeriod: 12, slowEmaPeriod: 48 }),
      sourceCode: "process.env.SECRET",
    };
    expect(() => compileStrategySpec(malicious, execution)).toThrow();
  });

  it("keeps execution controls owner-supplied and rejects invalid risk budgets", () => {
    expect(() => compileStrategySpec(
      spec("ema_crossover", { fastEmaPeriod: 12, slowEmaPeriod: 48 }),
      { ...execution, riskBps: 250 },
    )).toThrow(/Risk budget must be below stop-loss distance|risk budget must be below stop-loss distance/i);
  });
});
