import { createHash } from "node:crypto";
import { strategyFactoryEvaluationRequestSchema, type StrategyFactoryEvaluationRequest } from "@shared/strategyFactory";
import type { MarketCandle } from "../../market-data/core/MarketDataTypes";
import {
  BacktestInputError,
  runBacktest,
  validateBacktestCandleSeries,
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
  researchAssessment: {
    status: "promising" | "mixed" | "weak" | "insufficient";
    reasons: string[];
  };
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
  const researchAssessment = assessResearch(walkForward, costScenarios, monteCarlo);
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
      worstCostStressReturnPct: Math.min(...costScenarios.map(item => item.medianOutOfSampleReturnPct)),
      returnChangeAt2xPctPoints:
        costScenarios[2].medianOutOfSampleReturnPct - costScenarios[0].medianOutOfSampleReturnPct,
    },
    monteCarlo,
    researchAssessment,
    warnings: [
      "Training-window results are diagnostic only. The existing Walk-Forward engine does not optimize strategy parameters.",
      "Each out-of-sample window starts with a fresh virtual account; validation windows are non-overlapping.",
      "Monte Carlo samples only closed-trade returns from the non-overlapping out-of-sample validation folds using a moving-block bootstrap; it is not a forecast.",
      "The baseline and strategy benchmark are full-period in-sample references. Cost stress scenarios are evaluated through the same non-overlapping out-of-sample walk-forward folds; their median validation returns are compared.",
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
