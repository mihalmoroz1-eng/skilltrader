import { z } from "zod";
import { MARKET_DATA_INTERVALS } from "./marketData";

export const STRATEGY_FACTORY_PROMPT_VERSION = "strategy-factory-v2";

export const STRATEGY_FACTORY_STRATEGY_IDS = [
  "ema_crossover",
  "rsi_mean_reversion",
  "macd_momentum",
  "breakout",
  "donchian_atr",
] as const;

export const strategyFactoryRequestSchema = z.object({
  objective: z.string().trim().min(20).max(600),
  symbol: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9]+$/)
    .transform(value => value.toUpperCase()),
  interval: z.enum(MARKET_DATA_INTERVALS),
  allowedStrategies: z.array(z.enum(STRATEGY_FACTORY_STRATEGY_IDS)).min(1).max(5)
    .default([...STRATEGY_FACTORY_STRATEGY_IDS]),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.allowedStrategies).size !== value.allowedStrategies.length) {
    ctx.addIssue({
      code: "custom",
      path: ["allowedStrategies"],
      message: "Allowed strategy identifiers must be unique",
    });
  }
});

const nullableInteger = (min: number, max: number) =>
  z.number().int().min(min).max(max).nullable();

export const strategySpecParametersSchema = z.object({
  fastEmaPeriod: nullableInteger(2, 100),
  slowEmaPeriod: nullableInteger(3, 300),
  rsiPeriod: nullableInteger(2, 100),
  rsiOversoldLevel: nullableInteger(5, 45),
  rsiOverboughtLevel: nullableInteger(55, 95),
  macdFastPeriod: nullableInteger(2, 100),
  macdSlowPeriod: nullableInteger(3, 300),
  macdSignalPeriod: nullableInteger(2, 100),
  breakoutLookbackPeriod: nullableInteger(2, 500),
  breakoutBufferBps: nullableInteger(0, 500),
  donchianLookbackPeriod: nullableInteger(2, 500),
  donchianAtrPeriod: nullableInteger(2, 100),
  donchianAtrMultiplierBps: nullableInteger(5_000, 50_000),
  donchianMinimumStopBps: nullableInteger(10, 5_000),
  donchianBreakoutBufferBps: nullableInteger(0, 500),
}).strict();

export const strategySpecSchema = z.object({
  version: z.literal(1),
  strategyId: z.enum(STRATEGY_FACTORY_STRATEGY_IDS),
  name: z.string().trim().min(3).max(64),
  hypothesis: z.string().trim().min(20).max(500),
  entryLogic: z.string().trim().min(10).max(240),
  exitLogic: z.string().trim().min(10).max(240),
  parameters: strategySpecParametersSchema,
}).strict().superRefine((spec, ctx) => {
  const values = spec.parameters;
  const expectedParameters: Record<typeof spec.strategyId, readonly (keyof typeof values)[]> = {
    ema_crossover: ["fastEmaPeriod", "slowEmaPeriod"],
    rsi_mean_reversion: ["rsiPeriod", "rsiOversoldLevel", "rsiOverboughtLevel"],
    macd_momentum: ["macdFastPeriod", "macdSlowPeriod", "macdSignalPeriod"],
    breakout: ["breakoutLookbackPeriod", "breakoutBufferBps"],
    donchian_atr: ["donchianLookbackPeriod", "donchianAtrPeriod", "donchianAtrMultiplierBps", "donchianMinimumStopBps", "donchianBreakoutBufferBps"],
  };
  const expected = new Set(expectedParameters[spec.strategyId]);
  for (const [key, value] of Object.entries(values) as [keyof typeof values, number | null][]) {
    if (expected.has(key) !== (value !== null)) {
      ctx.addIssue({
        code: "custom",
        path: ["parameters", key],
        message: expected.has(key)
          ? "This parameter is required for the selected strategy"
          : "This parameter is not allowed for the selected strategy",
      });
    }
  }

  if (spec.strategyId === "ema_crossover" &&
      values.fastEmaPeriod !== null && values.slowEmaPeriod !== null &&
      values.fastEmaPeriod >= values.slowEmaPeriod) {
    ctx.addIssue({
      code: "custom",
      path: ["parameters", "fastEmaPeriod"],
      message: "Fast EMA period must be lower than slow EMA period",
    });
  }
  if (spec.strategyId === "rsi_mean_reversion" &&
      values.rsiOversoldLevel !== null && values.rsiOverboughtLevel !== null &&
      values.rsiOverboughtLevel - values.rsiOversoldLevel < 10) {
    ctx.addIssue({
      code: "custom",
      path: ["parameters", "rsiOverboughtLevel"],
      message: "RSI thresholds must be separated by at least 10 points",
    });
  }
  if (spec.strategyId === "macd_momentum" &&
      values.macdFastPeriod !== null && values.macdSlowPeriod !== null &&
      values.macdFastPeriod >= values.macdSlowPeriod) {
    ctx.addIssue({
      code: "custom",
      path: ["parameters", "macdFastPeriod"],
      message: "MACD fast period must be lower than slow period",
    });
  }
});

export const strategyFactoryExecutionSchema = z.object({
  symbol: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9]+$/)
    .transform(value => value.toUpperCase()),
  interval: z.enum(MARKET_DATA_INTERVALS),
  startTime: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  endTime: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  startingCapital: z.number().finite().min(1).max(1_000_000_000),
  riskBps: z.number().int().min(1).max(1_000),
  stopLossBps: z.number().int().min(10).max(5_000),
  takeProfitBps: z.number().int().min(10).max(10_000),
  feeBps: z.number().int().min(0).max(100),
  slippageBps: z.number().int().min(0).max(100),
  allowShort: z.boolean(),
}).strict().superRefine((value, ctx) => {
  if (value.endTime <= value.startTime) {
    ctx.addIssue({ code: "custom", path: ["endTime"], message: "endTime must be greater than startTime" });
  }
  if (value.endTime - value.startTime > 366 * 24 * 60 * 60 * 1000) {
    ctx.addIssue({ code: "custom", path: ["endTime"], message: "Backtest range cannot exceed 366 days" });
  }
  if (value.riskBps >= value.stopLossBps) {
    ctx.addIssue({ code: "custom", path: ["riskBps"], message: "Risk budget must be below stop-loss distance" });
  }
});

export type StrategyFactoryRequest = z.infer<typeof strategyFactoryRequestSchema>;
export type StrategySpec = z.infer<typeof strategySpecSchema>;
export type StrategyFactoryExecution = z.infer<typeof strategyFactoryExecutionSchema>;

const strategyFactoryWalkForwardSchema = z.object({
  trainingCandles: z.number().int().min(52).max(30_000),
  validationCandles: z.number().int().min(10).max(10_000),
  stepCandles: z.number().int().min(10).max(10_000),
  windowCount: z.number().int().min(2).max(12),
}).strict().superRefine((value, ctx) => {
  if (value.stepCandles < value.validationCandles) {
    ctx.addIssue({
      code: "custom",
      path: ["stepCandles"],
      message: "Walk-forward step must be at least as large as validation window",
    });
  }
  if (value.trainingCandles + (value.windowCount - 1) * value.stepCandles + value.validationCandles > 50_000) {
    ctx.addIssue({
      code: "custom",
      path: ["windowCount"],
      message: "Strategy evaluation cannot exceed 50,000 historical candles",
    });
  }
});

export const strategyFactoryEvaluationRequestSchema = z.object({
  spec: strategySpecSchema,
  execution: strategyFactoryExecutionSchema,
  walkForward: strategyFactoryWalkForwardSchema,
}).strict().superRefine((request, ctx) => {
  if (request.execution.feeBps > 50) {
    ctx.addIssue({
      code: "custom",
      path: ["execution", "feeBps"],
      message: "Fee must be at most 50 bps for the 2x cost stress scenario",
    });
  }
  if (request.execution.slippageBps > 50) {
    ctx.addIssue({
      code: "custom",
      path: ["execution", "slippageBps"],
      message: "Slippage must be at most 50 bps for the 2x cost stress scenario",
    });
  }

  const parameters = request.spec.parameters;
  const warmup = request.spec.strategyId === "ema_crossover"
    ? (parameters.slowEmaPeriod ?? 0) + 2
    : request.spec.strategyId === "rsi_mean_reversion"
      ? (parameters.rsiPeriod ?? 0) + 3
      : request.spec.strategyId === "macd_momentum"
        ? (parameters.macdSlowPeriod ?? 0) + (parameters.macdSignalPeriod ?? 0) + 1
        : request.spec.strategyId === "donchian_atr"
      ? Math.max((parameters.donchianLookbackPeriod ?? 0) + 2, (parameters.donchianAtrPeriod ?? 0) + 2)
      : (parameters.breakoutLookbackPeriod ?? 0) + 2;

  if (request.walkForward.trainingCandles < Math.max(warmup, 31)) {
    ctx.addIssue({
      code: "custom",
      path: ["walkForward", "trainingCandles"],
      message: "Training window must include strategy warm-up and at least 31 candles for regime analysis",
    });
  }
});

export type StrategyFactoryEvaluationRequest = z.infer<typeof strategyFactoryEvaluationRequestSchema>;
