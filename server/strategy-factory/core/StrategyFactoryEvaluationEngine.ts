import { createHash } from "node:crypto";
import { strategyFactoryEvaluationRequestSchema, type StrategyFactoryEvaluationRequest } from "@shared/strategyFactory";
import type { MarketCandle } from "../../market-data/core/MarketDataTypes";
import {
  BacktestInputError,
  runBacktest,
  validateBacktestCandleSeries,
  type BacktestConfig,
} from "../../backtesting/core/BacktestEngine";
import {
  runWalkForwardValidation,
  type WalkForwardValidationResult,
} from "../../backtesting/core/WalkForwardValidationEngine";
import {
  runStrategyBenchmark,
  type StrategyBenchmarkResult,
} from "../../backtesting/core/StrategyBenchmarkEngine";
import { compileStrategySpec } from "./StrategySpecCompiler";
import {
  evaluateStrategyAcceptancePolicy,
  type StrategyFactoryAcceptancePolicyResult,
} from "./StrategyFactoryAcceptancePolicy";
import type { StrategySpec } from "@shared/strategyFactory";

const MONTE_CARLO_SIMULATIONS = 1_000;
const MIN_MONTE_CARLO_TRADES = 10;
const COST_MULTIPLIERS = [1, 1.5, 2] as const;
const MAX_ACCOUNT_DRAWDOWN_PCT = 30;

export type StrategyFactoryCostScenario = {
  multiplier: number;
  feeBps: number;
  slippageBps: number;
  medianOutOfSampleReturnPct: number;
  worstOutOfSampleDrawdownPct: number;
  totalOutOfSampleTrades: number;
};

export type StrategyFactoryParameterScenario = {
  id: string;
  parameterOverrides: Record<string, number>;
  medianOutOfSampleReturnPct: number;
  worstOutOfSampleReturnPct: number;
  medianOutOfSampleDrawdownPct: number;
  worstOutOfSampleDrawdownPct: number;
  positiveOutOfSampleWindows: number;
  totalOutOfSampleTrades: number;
  windowCount: number;
  runIds: string[];
};

export type StrategyFactoryParameterSensitivity = {
  methodology: string[];
  scenarios: StrategyFactoryParameterScenario[];
  metrics: {
    medianReturnSpreadPct: number;
    profitableVariantsPct: number;
    worstVariantOutOfSampleDrawdownPct: number;
    totalOutOfSampleTradesAcrossVariants: number;
  };
  executionEligible: false;
};

export type StrategyFactoryMonteCarloResult = {
  status: "completed" | "insufficient_sample";
  simulations: number;
  sampleTrades: number;
  blockLength: number;
  finalReturnPct: {
    p05: number | null;
    median: number | null;
    p95: number | null;
  };
  maxDrawdownPct: {
    p05: number | null;
    median: number | null;
    p95: number | null;
  };
  probabilityOfLossPct: number | null;
  probabilityOfDrawdownOver20Pct: number | null;
  methodology: string[];
};

export type StrategyFactoryEvaluationResult = {
  runId: string;
  specDigest: string;
  dataDigest: string;
  symbol: string;
  interval: string;
  strategy: string;
  generatedAt: number;
  baseline: {
    runId: string;
    returnPct: number;
    maxDrawdownPct: number;
    totalTrades: number;
    feesPaid: number;
  };
  walkForward: WalkForwardValidationResult;
  benchmark: StrategyBenchmarkResult;
  costSensitivity: {
    scenarios: StrategyFactoryCostScenario[];
    worstCostStressReturnPct: number;
    returnChangeAt2xPctPoints: number;
  };
  monteCarlo: StrategyFactoryMonteCarloResult;
  parameterSensitivity: StrategyFactoryParameterSensitivity;
  researchAssessment: {
    status: "promising" | "mixed" | "weak" | "insufficient";
    reasons: string[];
  };
  acceptancePolicy: StrategyFactoryAcceptancePolicyResult;
  warnings: string[];
  executionEligible: false;
  paperMutationEligible: false;
  promotionEligible: false;
};

export class StrategyFactoryEvaluationInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrategyFactoryEvaluationInputError";
  }
}

function sha256(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string") {
    throw new StrategyFactoryEvaluationInputError("Evaluation payload is not serializable");
  }
  return createHash("sha256").update(serialized).digest("hex");
}

function createSeed(value: string): number {
  const parsed = Number.parseInt(value.slice(0, 8), 16);
  return parsed === 0 ? 0x9e3779b9 : parsed >>> 0;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function percentile(sorted: number[], quantile: number): number {
  if (sorted.length === 0) throw new StrategyFactoryEvaluationInputError("Cannot calculate a percentile from an empty sample");
  const position = (sorted.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const fraction = position - lowerIndex;
  return sorted[lowerIndex] + (sorted[upperIndex] - sorted[lowerIndex]) * fraction;
}

function monteCarloBootstrap(
  trades: Array<{ netReturnPct: number }>,
  riskBps: number,
  stopLossBps: number,
  seed: number,
): StrategyFactoryMonteCarloResult {
  const methodology = [
    "Uses only completed trades from the non-overlapping out-of-sample validation folds; no training-window trades or future observations are sampled.",
    "Each trade return is converted to an account-equity return using the engine's fixed per-trade risk fraction riskBps / stopLossBps.",
    "Moving blocks of up to five consecutive out-of-sample trades are sampled with circular wrap-around to retain limited local trade-order dependence.",
    "1,000 deterministic bootstrap paths are generated from a SHA-256-derived seed; the same data and configuration reproduce the same result.",
    "This is a historical resampling diagnostic, not a forecast or a probability calibrated to future market conditions.",
  ];

  if (trades.length < MIN_MONTE_CARLO_TRADES) {
    return {
      status: "insufficient_sample",
      simulations: 0,
      sampleTrades: trades.length,
      blockLength: 0,
      finalReturnPct: { p05: null, median: null, p95: null },
      maxDrawdownPct: { p05: null, median: null, p95: null },
      probabilityOfLossPct: null,
      probabilityOfDrawdownOver20Pct: null,
      methodology,
    };
  }

  const riskFraction = riskBps / stopLossBps;
  const accountReturns = trades.map(trade => {
    const value = trade.netReturnPct / 100 * riskFraction;
    if (!Number.isFinite(value) || value <= -1) {
      return -1;
    }
    return value;
  });
  const blockLength = Math.max(1, Math.min(5, Math.round(Math.sqrt(accountReturns.length))));
  const random = createRandom(seed);
  const finalReturns: number[] = [];
  const maximumDrawdowns: number[] = [];
  let lossPaths = 0;
  let drawdownOver20Paths = 0;

  for (let simulation = 0; simulation < MONTE_CARLO_SIMULATIONS; simulation += 1) {
    let equity = 1;
    let peak = 1;
    let maximumDrawdown = 0;
    let sampled = 0;

    while (sampled < accountReturns.length) {
      const blockStart = Math.floor(random() * accountReturns.length);
      for (let offset = 0; offset < blockLength && sampled < accountReturns.length; offset += 1) {
        const accountReturn = accountReturns[(blockStart + offset) % accountReturns.length];
        equity = accountReturn <= -1 ? 0 : equity * (1 + accountReturn);
        sampled += 1;
        peak = Math.max(peak, equity);
        const drawdown = peak > 0 ? (peak - equity) / peak * 100 : 100;
        maximumDrawdown = Math.max(maximumDrawdown, drawdown);
      }
    }

    const finalReturnPct = (equity - 1) * 100;
    finalReturns.push(finalReturnPct);
    maximumDrawdowns.push(maximumDrawdown);
    if (finalReturnPct < 0) lossPaths += 1;
    if (maximumDrawdown > 20) drawdownOver20Paths += 1;
  }

  finalReturns.sort((a, b) => a - b);
  maximumDrawdowns.sort((a, b) => a - b);

  return {
    status: "completed",
    simulations: MONTE_CARLO_SIMULATIONS,
    sampleTrades: trades.length,
    blockLength,
    finalReturnPct: {
      p05: percentile(finalReturns, 0.05),
      median: percentile(finalReturns, 0.5),
      p95: percentile(finalReturns, 0.95),
    },
    maxDrawdownPct: {
      p05: percentile(maximumDrawdowns, 0.05),
      median: percentile(maximumDrawdowns, 0.5),
      p95: percentile(maximumDrawdowns, 0.95),
    },
    probabilityOfLossPct: lossPaths / MONTE_CARLO_SIMULATIONS * 100,
    probabilityOfDrawdownOver20Pct: drawdownOver20Paths / MONTE_CARLO_SIMULATIONS * 100,
    methodology,
  };
}

type StrategyParameterKey =
  | "fastEmaPeriod"
  | "slowEmaPeriod"
  | "rsiPeriod"
  | "rsiOversoldLevel"
  | "rsiOverboughtLevel"
  | "macdFastPeriod"
  | "macdSlowPeriod"
  | "macdSignalPeriod"
  | "breakoutLookbackPeriod"
  | "breakoutBufferBps"
  | "donchianLookbackPeriod"
  | "donchianAtrPeriod"
  | "donchianAtrMultiplierBps"
  | "donchianMinimumStopBps"
  | "donchianBreakoutBufferBps";

type StrategyParameterVariant = {
  id: string;
  parameterOverrides: Partial<Pick<BacktestConfig, StrategyParameterKey>>;
};

function createParameterVariants(spec: StrategySpec, riskBps: number): StrategyParameterVariant[] {
  const values = spec.parameters;
  const variants: StrategyParameterVariant[] = [];
  const add = (key: StrategyParameterKey, value: number, minimum: number, maximum: number) => {
    if (!Number.isInteger(value) || value < minimum || value > maximum) return;
    const parameterOverrides = { [key]: value } as Partial<Pick<BacktestConfig, StrategyParameterKey>>;
    const existing = variants.find(item =>
      JSON.stringify(item.parameterOverrides) === JSON.stringify(parameterOverrides),
    );
    if (!existing) variants.push({
      id: `${key}_${value}`,
      parameterOverrides,
    });
  };

  switch (spec.strategyId) {
    case "ema_crossover": {
      const fast = values.fastEmaPeriod;
      const slow = values.slowEmaPeriod;
      if (fast === null || slow === null) throw new StrategyFactoryEvaluationInputError("EMA parameters are incomplete");
      for (const delta of [-2, -1, 1, 2]) {
        const candidate = fast + delta;
        if (candidate < slow) add("fastEmaPeriod", candidate, 2, 100);
      }
      for (const delta of [-5, 5]) {
        const candidate = slow + delta;
        if (candidate > fast) add("slowEmaPeriod", candidate, 3, 300);
      }
      break;
    }
    case "rsi_mean_reversion": {
      const period = values.rsiPeriod;
      const oversold = values.rsiOversoldLevel;
      const overbought = values.rsiOverboughtLevel;
      if (period === null || oversold === null || overbought === null) {
        throw new StrategyFactoryEvaluationInputError("RSI parameters are incomplete");
      }
      for (const delta of [-2, 2]) add("rsiPeriod", period + delta, 2, 100);
      for (const delta of [-5, 5]) {
        const candidate = oversold + delta;
        if (overbought - candidate >= 10) add("rsiOversoldLevel", candidate, 5, 45);
      }
      for (const delta of [-5, 5]) {
        const candidate = overbought + delta;
        if (candidate - oversold >= 10) add("rsiOverboughtLevel", candidate, 55, 95);
      }
      break;
    }
    case "macd_momentum": {
      const fast = values.macdFastPeriod;
      const slow = values.macdSlowPeriod;
      const signal = values.macdSignalPeriod;
      if (fast === null || slow === null || signal === null) {
        throw new StrategyFactoryEvaluationInputError("MACD parameters are incomplete");
      }
      for (const delta of [-2, 2]) {
        const candidate = fast + delta;
        if (candidate < slow) add("macdFastPeriod", candidate, 2, 100);
      }
      for (const delta of [-3, 3]) {
        const candidate = slow + delta;
        if (candidate > fast) add("macdSlowPeriod", candidate, 3, 300);
      }
      for (const delta of [-2, 2]) add("macdSignalPeriod", signal + delta, 2, 100);
      break;
    }
    case "breakout": {
      const lookback = values.breakoutLookbackPeriod;
      const buffer = values.breakoutBufferBps;
      if (lookback === null || buffer === null) {
        throw new StrategyFactoryEvaluationInputError("Breakout parameters are incomplete");
      }
      for (const delta of [-10, -5, 5, 10]) {
        add("breakoutLookbackPeriod", lookback + delta, 2, 500);
      }
      for (const delta of [-5, 5]) {
        add("breakoutBufferBps", buffer + delta, 0, 500);
      }
      break;
    }
    case "donchian_atr": {
      const lookback = values.donchianLookbackPeriod;
      const atrPeriod = values.donchianAtrPeriod;
      const multiplier = values.donchianAtrMultiplierBps;
      const minimumStop = values.donchianMinimumStopBps;
      const buffer = values.donchianBreakoutBufferBps;
      if (lookback === null || atrPeriod === null || multiplier === null || minimumStop === null || buffer === null) {
        throw new StrategyFactoryEvaluationInputError("Donchian + ATR parameters are incomplete");
      }
      for (const delta of [-5, 5]) add("donchianLookbackPeriod", lookback + delta, 2, 500);
      for (const delta of [-2, 2]) add("donchianAtrPeriod", atrPeriod + delta, 2, 100);
      for (const delta of [-2_500, 2_500]) add("donchianAtrMultiplierBps", multiplier + delta, 5_000, 50_000);
      for (const delta of [-10, 10]) {
        const candidate = minimumStop + delta;
        if (candidate > riskBps) add("donchianMinimumStopBps", candidate, 10, 5_000);
      }
      for (const delta of [-5, 5]) add("donchianBreakoutBufferBps", buffer + delta, 0, 500);
      break;
    }
  }

  return variants.slice(0, 6);
}

function strategyMinimumHistory(
  strategyId: StrategySpec["strategyId"],
  parameters: StrategySpec["parameters"],
  overrides: Partial<Pick<BacktestConfig, StrategyParameterKey>>,
): number {
  const effective = { ...parameters, ...overrides };
  switch (strategyId) {
    case "ema_crossover":
      return (effective.slowEmaPeriod ?? 0) + 2;
    case "rsi_mean_reversion":
      return (effective.rsiPeriod ?? 0) + 3;
    case "macd_momentum":
      return (effective.macdSlowPeriod ?? 0) + (effective.macdSignalPeriod ?? 0) + 1;
    case "breakout":
      return (effective.breakoutLookbackPeriod ?? 0) + 2;
    case "donchian_atr":
      return Math.max((effective.donchianLookbackPeriod ?? 0) + 2, (effective.donchianAtrPeriod ?? 0) + 2);
  }
  throw new StrategyFactoryEvaluationInputError("Unsupported strategy template for sensitivity analysis");
}

function calculateParameterSensitivity(
  candles: MarketCandle[],
  spec: StrategySpec,
  config: BacktestConfig,
  walkForward: StrategyFactoryEvaluationRequest["walkForward"],
): StrategyFactoryParameterSensitivity {
  const variants = createParameterVariants(spec, config.riskBps);
  const requiredCandles = walkForward.trainingCandles +
    (walkForward.windowCount - 1) * walkForward.stepCandles +
    walkForward.validationCandles;
  const evaluationCandles = candles.slice(candles.length - requiredCandles);
  const methodology = [
    "Uses a fixed, bounded set of neighboring parameter perturbations for the selected built-in strategy template.",
    "Every parameter variant is scored only on the same chronological out-of-sample validation windows used by Walk-Forward; training candles warm up indicators and provide only the last completed-candle signal that may be filled at the first validation candle open.",
    "Each fold starts with a fresh virtual account. No parameter is fitted, optimized, ranked or automatically selected.",
    "Only variants whose required warm-up fits inside the owner-supplied training window are included.",
    "This is parameter sensitivity research, not a hyperparameter search or a promotion gate.",
  ];

  const scenarios: StrategyFactoryParameterScenario[] = [];
  for (const variant of variants) {
    if (strategyMinimumHistory(spec.strategyId, spec.parameters, variant.parameterOverrides) >
        walkForward.trainingCandles) {
      continue;
    }
    const foldResults: Array<{
      returnPct: number;
      drawdownPct: number;
      totalTrades: number;
      runId: string;
    }> = [];

    for (let fold = 0; fold < walkForward.windowCount; fold += 1) {
      const trainingStartIndex = fold * walkForward.stepCandles;
      const validationStartIndex = trainingStartIndex + walkForward.trainingCandles;
      const validationEndIndex = validationStartIndex + walkForward.validationCandles;
      const trainingAndValidation = evaluationCandles.slice(trainingStartIndex, validationEndIndex);
      if (trainingAndValidation.length !== walkForward.trainingCandles + walkForward.validationCandles) {
        throw new StrategyFactoryEvaluationInputError("Parameter sensitivity fold is incomplete");
      }
      const result = runBacktest(trainingAndValidation, {
        ...config,
        ...variant.parameterOverrides,
        evaluationStartIndex: walkForward.trainingCandles,
      });
      foldResults.push({
        returnPct: result.metrics.totalReturnPct,
        drawdownPct: result.metrics.maxDrawdownPct,
        totalTrades: result.metrics.totalTrades,
        runId: result.runId,
      });
    }

    const returns = foldResults.map(item => item.returnPct).sort((a, b) => a - b);
    const drawdowns = foldResults.map(item => item.drawdownPct).sort((a, b) => a - b);
    scenarios.push({
      id: variant.id,
      parameterOverrides: Object.fromEntries(
        Object.entries(variant.parameterOverrides).filter((entry): entry is [string, number] =>
          typeof entry[1] === "number",
        ),
      ),
      medianOutOfSampleReturnPct: percentile(returns, 0.5),
      worstOutOfSampleReturnPct: Math.min(...returns),
      medianOutOfSampleDrawdownPct: percentile(drawdowns, 0.5),
      worstOutOfSampleDrawdownPct: Math.max(...drawdowns),
      positiveOutOfSampleWindows: foldResults.filter(item => item.returnPct > 0).length,
      totalOutOfSampleTrades: foldResults.reduce((sum, item) => sum + item.totalTrades, 0),
      windowCount: foldResults.length,
      runIds: foldResults.map(item => item.runId),
    });
  }

  if (scenarios.length === 0) {
    throw new StrategyFactoryEvaluationInputError(
      "No neighboring parameter variants fit inside the configured training warm-up window",
    );
  }

  const medianReturns = scenarios.map(item => item.medianOutOfSampleReturnPct).sort((a, b) => a - b);
  return {
    methodology,
    scenarios,
    metrics: {
      medianReturnSpreadPct: Math.max(...medianReturns) - Math.min(...medianReturns),
      profitableVariantsPct: scenarios.filter(item => item.medianOutOfSampleReturnPct > 0).length /
        scenarios.length * 100,
      worstVariantOutOfSampleDrawdownPct: Math.max(...scenarios.map(item => item.worstOutOfSampleDrawdownPct)),
      totalOutOfSampleTradesAcrossVariants: scenarios.reduce((sum, item) => sum + item.totalOutOfSampleTrades, 0),
    },
    executionEligible: false,
  };
}

function assessResearch(
  walkForward: WalkForwardValidationResult,
  costScenarios: StrategyFactoryCostScenario[],
  monteCarlo: StrategyFactoryMonteCarloResult,
): StrategyFactoryEvaluationResult["researchAssessment"] {
  const reasons: string[] = [];
  const positiveWindowPct = walkForward.metrics.positiveValidationWindowPct;
  const worstDrawdown = walkForward.metrics.worstValidationDrawdownPct;
  const medianOosReturn = walkForward.metrics.medianValidationReturnPct;
  const worstCostReturn = Math.min(...costScenarios.map(item => item.medianOutOfSampleReturnPct));

  if (walkForward.metrics.totalValidationTrades < MIN_MONTE_CARLO_TRADES) {
    reasons.push("Out-of-sample trade count is below the minimum sample threshold.");
  }
  if (medianOosReturn <= 0) {
    reasons.push("Median out-of-sample window return is not positive.");
  }
  if (positiveWindowPct < 50) {
    reasons.push("Fewer than half of the out-of-sample windows are positive.");
  }
  if (worstDrawdown > MAX_ACCOUNT_DRAWDOWN_PCT) {
    reasons.push("Worst out-of-sample drawdown exceeds the fixed 30% research warning threshold.");
  }
  if (worstCostReturn <= 0) {
    reasons.push("At least one stressed transaction-cost scenario has a non-positive return.");
  }
  if (monteCarlo.status !== "completed") {
    reasons.push("Monte Carlo bootstrap has insufficient closed-trade observations.");
  } else if ((monteCarlo.finalReturnPct.median ?? 0) <= 0) {
    reasons.push("Median Monte Carlo resampled return is not positive.");
  }

  const sufficient = walkForward.metrics.totalValidationTrades >= MIN_MONTE_CARLO_TRADES &&
    monteCarlo.status === "completed";
  const promising = sufficient &&
    medianOosReturn > 0 &&
    positiveWindowPct >= 66.6667 &&
    worstDrawdown <= MAX_ACCOUNT_DRAWDOWN_PCT &&
    worstCostReturn > 0 &&
    (monteCarlo.finalReturnPct.median ?? 0) > 0;

  if (promising) {
    return {
      status: "promising",
      reasons: ["Research thresholds were met; this is not a promotion or execution approval."],
    };
  }
  return {
    status: !sufficient ? "insufficient" : reasons.length >= 3 ? "weak" : "mixed",
    reasons: reasons.length ? reasons : ["The evidence is mixed and requires owner review."],
  };
}

/**
 * Runs a bounded, deterministic research evaluation of an AI strategy draft.
 * It never optimizes parameters, persists a strategy, creates a signal or mutates a PAPER account.
 */
export function evaluateStrategyDraft(
  candles: MarketCandle[],
  requestInput: StrategyFactoryEvaluationRequest | unknown,
  now = Date.now(),
): StrategyFactoryEvaluationResult {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isFinite(new Date(now).getTime())) {
    throw new StrategyFactoryEvaluationInputError("Evaluation clock must be a valid non-negative timestamp");
  }
  if (!Array.isArray(candles) || candles.length > 50_000) {
    throw new StrategyFactoryEvaluationInputError("Strategy evaluation is limited to 50,000 historical candles");
  }

  const request = parseEvaluationRequest(requestInput);
  const compiled = compileStrategySpec(request.spec, request.execution);
  const { startTime, endTime, ...backtestConfig } = compiled;

  const selectedCandles = candles.filter(candle =>
    candle.openTime >= startTime && candle.closeTime <= endTime,
  );
  if (selectedCandles.length < request.walkForward.trainingCandles +
      (request.walkForward.windowCount - 1) * request.walkForward.stepCandles +
      request.walkForward.validationCandles) {
    throw new StrategyFactoryEvaluationInputError("Insufficient contiguous historical candles for the requested out-of-sample windows");
  }
  try {
    validateBacktestCandleSeries(selectedCandles, backtestConfig.interval);
  } catch (error) {
    if (error instanceof BacktestInputError) {
      throw new StrategyFactoryEvaluationInputError(error.message);
    }
    throw error;
  }

  const baseline = runBacktest(selectedCandles, backtestConfig);
  const walkForward = runWalkForwardValidation(selectedCandles, {
    ...backtestConfig,
    ...request.walkForward,
    regimeLookback: 30,
    trendThresholdBps: 100,
    rangeThresholdBps: 50,
    highVolatilityThresholdBps: 200,
  });
  const benchmark = runStrategyBenchmark(selectedCandles, backtestConfig);

  const walkForwardConfig = {
    ...request.walkForward,
    regimeLookback: 30,
    trendThresholdBps: 100,
    rangeThresholdBps: 50,
    highVolatilityThresholdBps: 200,
  };
  const costScenarios = COST_MULTIPLIERS.map(multiplier => {
    const stressedWalkForward = runWalkForwardValidation(selectedCandles, {
      ...backtestConfig,
      ...walkForwardConfig,
      feeBps: Math.round(backtestConfig.feeBps * multiplier),
      slippageBps: Math.round(backtestConfig.slippageBps * multiplier),
    });
    return {
      multiplier,
      feeBps: Math.round(backtestConfig.feeBps * multiplier),
      slippageBps: Math.round(backtestConfig.slippageBps * multiplier),
      medianOutOfSampleReturnPct: stressedWalkForward.metrics.medianValidationReturnPct,
      worstOutOfSampleDrawdownPct: stressedWalkForward.metrics.worstValidationDrawdownPct,
      totalOutOfSampleTrades: stressedWalkForward.metrics.totalValidationTrades,
    };
  });

  const specDigest = sha256(request.spec);
  const dataDigest = baseline.dataDigest;
  const outOfSampleTradeReturns = walkForward.windows.flatMap(window =>
    window.validation.tradeReturnsPct.map(netReturnPct => ({ netReturnPct })),
  );
  const monteCarlo = monteCarloBootstrap(
    outOfSampleTradeReturns,
    backtestConfig.riskBps,
    backtestConfig.stopLossBps,
    createSeed(sha256({ specDigest, dataDigest, backtestConfig, source: "walk-forward-oos" })),
  );
  const parameterSensitivity = calculateParameterSensitivity(selectedCandles, request.spec, backtestConfig, request.walkForward);
  const researchAssessment = assessResearch(walkForward, costScenarios, monteCarlo);
  const worstCostStressReturnPct = Math.min(...costScenarios.map(item => item.medianOutOfSampleReturnPct));
  const acceptancePolicy = evaluateStrategyAcceptancePolicy({
    walkForward,
    costSensitivity: { worstCostStressReturnPct },
    monteCarlo,
    parameterSensitivity,
  });
  const runId = sha256({
    specDigest,
    dataDigest,
    backtestRunId: baseline.runId,
    walkForwardRunId: walkForward.runId,
    benchmarkRunId: benchmark.runId,
  }).slice(0, 24);

  return {
    runId,
    specDigest,
    dataDigest,
    symbol: baseline.symbol,
    interval: baseline.interval,
    strategy: baseline.strategy,
    generatedAt: now,
    baseline: {
      runId: baseline.runId,
      returnPct: baseline.metrics.totalReturnPct,
      maxDrawdownPct: baseline.metrics.maxDrawdownPct,
      totalTrades: baseline.metrics.totalTrades,
      feesPaid: baseline.metrics.feesPaid,
    },
    walkForward,
    benchmark,
    costSensitivity: {
      scenarios: costScenarios,
      worstCostStressReturnPct,
      returnChangeAt2xPctPoints:
        costScenarios[2].medianOutOfSampleReturnPct - costScenarios[0].medianOutOfSampleReturnPct,
    },
    monteCarlo,
    parameterSensitivity,
    researchAssessment,
    acceptancePolicy,
    warnings: [
      "Training-window results are diagnostic only. The existing Walk-Forward engine does not optimize strategy parameters.",
      "Each out-of-sample window starts with a fresh virtual account; validation windows are non-overlapping.",
      "Monte Carlo samples only closed-trade returns from the non-overlapping out-of-sample validation folds using a moving-block bootstrap; it is not a forecast.",
      "The baseline and strategy benchmark are full-period in-sample references. Cost stress scenarios are evaluated through the same non-overlapping out-of-sample walk-forward folds; their median validation returns are compared.",
      "Parameter sensitivity perturbs neighboring values inside the same OOS folds; variants are not optimized or selected, and the output is not a promotion gate.",
      "The output is research-only. Promotion, PAPER mutation, signals and exchange orders are not available in this evaluation path.",
    ],
    executionEligible: false,
    paperMutationEligible: false,
    promotionEligible: false,
  };
}

function parseEvaluationRequest(input: unknown): StrategyFactoryEvaluationRequest {
  return strategyFactoryEvaluationRequestSchema.parse(input);
}
