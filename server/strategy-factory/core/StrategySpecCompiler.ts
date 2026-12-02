import { backtestRequestSchema, type BacktestRequest } from "@shared/backtest";
import {
  strategyFactoryExecutionSchema,
  strategySpecSchema,
  type StrategyFactoryExecution,
  type StrategySpec,
} from "@shared/strategyFactory";

/**
 * Compiles a declarative, allow-listed strategy template into the existing
 * deterministic backtest contract. It never evaluates model-generated code.
 */
export function compileStrategySpec(
  specInput: unknown,
  executionInput: unknown,
): BacktestRequest {
  const spec = strategySpecSchema.parse(specInput);
  const execution = strategyFactoryExecutionSchema.parse(executionInput);
  const parameters = spec.parameters;

  const strategyParameters: Record<string, number> = {};
  switch (spec.strategyId) {
    case "ema_crossover":
      strategyParameters.fastEmaPeriod = parameters.fastEmaPeriod!;
      strategyParameters.slowEmaPeriod = parameters.slowEmaPeriod!;
      break;
    case "rsi_mean_reversion":
      strategyParameters.rsiPeriod = parameters.rsiPeriod!;
      strategyParameters.rsiOversoldLevel = parameters.rsiOversoldLevel!;
      strategyParameters.rsiOverboughtLevel = parameters.rsiOverboughtLevel!;
      break;
    case "macd_momentum":
      strategyParameters.macdFastPeriod = parameters.macdFastPeriod!;
      strategyParameters.macdSlowPeriod = parameters.macdSlowPeriod!;
      strategyParameters.macdSignalPeriod = parameters.macdSignalPeriod!;
      break;
    case "breakout":
      strategyParameters.breakoutLookbackPeriod = parameters.breakoutLookbackPeriod!;
      strategyParameters.breakoutBufferBps = parameters.breakoutBufferBps!;
      break;
    case "donchian_atr":
      strategyParameters.donchianLookbackPeriod = parameters.donchianLookbackPeriod!;
      strategyParameters.donchianAtrPeriod = parameters.donchianAtrPeriod!;
      strategyParameters.donchianAtrMultiplierBps = parameters.donchianAtrMultiplierBps!;
      strategyParameters.donchianMinimumStopBps = parameters.donchianMinimumStopBps!;
      strategyParameters.donchianBreakoutBufferBps = parameters.donchianBreakoutBufferBps!;
      break;
  }

  const compiled = backtestRequestSchema.parse({
    ...execution,
    strategy: spec.strategyId,
    ...strategyParameters,
  });

  return compiled satisfies BacktestRequest;
}
