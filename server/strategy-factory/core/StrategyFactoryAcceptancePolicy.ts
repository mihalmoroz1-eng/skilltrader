export const STRATEGY_FACTORY_ACCEPTANCE_POLICY_VERSION = "strategy-screen-v1.0.0";

export const STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS = Object.freeze({
  minimumOutOfSampleTrades: 30,
  minimumOutOfSampleWindows: 3,
  minimumPositiveOutOfSampleWindowsNumerator: 2,
  minimumPositiveOutOfSampleWindowsDenominator: 3,
  minimumMedianOutOfSampleReturnPct: 0,
  maximumWorstOutOfSampleDrawdownPct: 30,
  minimumWorstCostStressReturnPct: 0,
  minimumMonteCarloTrades: 30,
  minimumMonteCarloMedianReturnPct: 0,
  minimumProfitableParameterVariantsPct: 50,
  maximumParameterVariantDrawdownPct: 30,
  minimumParameterVariants: 2,
});

export type StrategyFactoryAcceptanceCheckKey =
  | "oos_trade_count"
  | "oos_window_count"
  | "median_oos_return"
  | "positive_oos_windows"
  | "worst_oos_drawdown"
  | "cost_stress"
  | "monte_carlo"
  | "parameter_variant_profitability"
  | "parameter_variant_drawdown";

export type StrategyFactoryAcceptanceCheckStatus = "passed" | "failed" | "insufficient";

export type StrategyFactoryAcceptanceCheck = {
  key: StrategyFactoryAcceptanceCheckKey;
  status: StrategyFactoryAcceptanceCheckStatus;
  observed: number | null;
  unit: "trades" | "windows" | "percent";
  threshold: string;
  reason: string;
};

export type StrategyFactoryAcceptancePolicyResult = {
  version: typeof STRATEGY_FACTORY_ACCEPTANCE_POLICY_VERSION;
  status: "screening_passed" | "screening_failed" | "insufficient_evidence";
  checks: StrategyFactoryAcceptanceCheck[];
  disclaimer: string;
  executionEligible: false;
  paperMutationEligible: false;
  promotionEligible: false;
};

export type StrategyFactoryAcceptancePolicyInput = {
  walkForward: {
    metrics: {
      totalValidationTrades: number;
      windowCount: number;
      medianValidationReturnPct: number;
      positiveValidationWindowPct: number;
      positiveValidationWindows: number;
      worstValidationDrawdownPct: number;
    };
  };
  costSensitivity: {
    worstCostStressReturnPct: number;
  };
  monteCarlo: {
    status: "completed" | "insufficient_sample";
    sampleTrades: number;
    finalReturnPct: {
      median: number | null;
    };
  };
  parameterSensitivity: {
    scenarios: unknown[];
    metrics: {
      profitableVariantsPct: number;
      worstVariantOutOfSampleDrawdownPct: number;
    };
  };
};

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value);
}

function check(
  key: StrategyFactoryAcceptanceCheckKey,
  status: StrategyFactoryAcceptanceCheckStatus,
  observed: number | null,
  unit: StrategyFactoryAcceptanceCheck["unit"],
  threshold: string,
  reason: string,
): StrategyFactoryAcceptanceCheck {
  return { key, status, observed, unit, threshold, reason };
}

/**
 * Applies fixed, versioned research-screen thresholds.
 *
 * The thresholds are predeclared engineering guardrails, not statistically
 * calibrated investment criteria. A pass never authorizes promotion, PAPER
 * mutation, order placement or live trading.
 */
export function evaluateStrategyAcceptancePolicy(
  input: StrategyFactoryAcceptancePolicyInput,
): StrategyFactoryAcceptancePolicyResult {
  const thresholds = STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS;
  const metrics = input.walkForward.metrics;
  const enoughTrades = Number.isSafeInteger(metrics.totalValidationTrades) &&
    metrics.totalValidationTrades >= thresholds.minimumOutOfSampleTrades;
  const enoughWindows = Number.isSafeInteger(metrics.windowCount) &&
    metrics.windowCount >= thresholds.minimumOutOfSampleWindows;
  const enoughOutOfSampleEvidence = enoughTrades && enoughWindows;
  const requiredPositiveWindows = Number.isSafeInteger(metrics.windowCount)
    ? Math.ceil(metrics.windowCount * thresholds.minimumPositiveOutOfSampleWindowsNumerator /
      thresholds.minimumPositiveOutOfSampleWindowsDenominator)
    : Number.POSITIVE_INFINITY;
  const hasPositiveWindowCount = Number.isSafeInteger(metrics.positiveValidationWindows);

  const checks: StrategyFactoryAcceptanceCheck[] = [
    check(
      "oos_trade_count",
      enoughTrades ? "passed" : "insufficient",
      Number.isSafeInteger(metrics.totalValidationTrades) ? metrics.totalValidationTrades : null,
      "trades",
      `≥ ${thresholds.minimumOutOfSampleTrades}`,
      enoughTrades
        ? "Количество закрытых OOS-сделок достигло заранее установленного минимума."
        : "Недостаточно закрытых OOS-сделок для содержательной оценки.",
    ),
    check(
      "oos_window_count",
      enoughWindows ? "passed" : "insufficient",
      Number.isSafeInteger(metrics.windowCount) ? metrics.windowCount : null,
      "windows",
      `≥ ${thresholds.minimumOutOfSampleWindows}`,
      enoughWindows
        ? "Использовано достаточно непересекающихся OOS-окон."
        : "Нужно не менее трёх непересекающихся OOS-окон.",
    ),
    check(
      "median_oos_return",
      enoughOutOfSampleEvidence && isFiniteNumber(metrics.medianValidationReturnPct)
        ? metrics.medianValidationReturnPct > thresholds.minimumMedianOutOfSampleReturnPct ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(metrics.medianValidationReturnPct) ? metrics.medianValidationReturnPct : null,
      "percent",
      `> ${thresholds.minimumMedianOutOfSampleReturnPct}%`,
      !enoughOutOfSampleEvidence
        ? "Доходность не оценивается до набора минимальной OOS-выборки."
        : metrics.medianValidationReturnPct > thresholds.minimumMedianOutOfSampleReturnPct
          ? "Медианная OOS-доходность после заданных издержек положительна."
          : "Медианная OOS-доходность должна быть положительной.",
    ),
    check(
      "positive_oos_windows",
      enoughOutOfSampleEvidence && hasPositiveWindowCount && isFiniteNumber(metrics.positiveValidationWindowPct)
        ? metrics.positiveValidationWindows >= requiredPositiveWindows ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(metrics.positiveValidationWindowPct) ? metrics.positiveValidationWindowPct : null,
      "percent",
      `≥ ${requiredPositiveWindows} / ${metrics.windowCount} окон (${thresholds.minimumPositiveOutOfSampleWindowsNumerator}/${thresholds.minimumPositiveOutOfSampleWindowsDenominator})`,
      !enoughOutOfSampleEvidence || !hasPositiveWindowCount
        ? "Доля положительных окон не оценивается при недостаточной OOS-выборке."
        : metrics.positiveValidationWindows >= requiredPositiveWindows
          ? "Достаточная доля независимых OOS-окон завершилась положительно."
          : "Доля положительных OOS-окон ниже заранее установленного порога.",
    ),
    check(
      "worst_oos_drawdown",
      enoughOutOfSampleEvidence && isFiniteNumber(metrics.worstValidationDrawdownPct)
        ? metrics.worstValidationDrawdownPct <= thresholds.maximumWorstOutOfSampleDrawdownPct ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(metrics.worstValidationDrawdownPct) ? metrics.worstValidationDrawdownPct : null,
      "percent",
      `≤ ${thresholds.maximumWorstOutOfSampleDrawdownPct}%`,
      !enoughOutOfSampleEvidence
        ? "Просадка не оценивается до набора минимальной OOS-выборки."
        : metrics.worstValidationDrawdownPct <= thresholds.maximumWorstOutOfSampleDrawdownPct
          ? "Худшая просадка OOS находится в пределах исследовательского лимита."
          : "Худшая просадка OOS превышает исследовательский лимит.",
    ),
    check(
      "cost_stress",
      enoughOutOfSampleEvidence && isFiniteNumber(input.costSensitivity.worstCostStressReturnPct)
        ? input.costSensitivity.worstCostStressReturnPct > thresholds.minimumWorstCostStressReturnPct ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(input.costSensitivity.worstCostStressReturnPct)
        ? input.costSensitivity.worstCostStressReturnPct
        : null,
      "percent",
      `> ${thresholds.minimumWorstCostStressReturnPct}%`,
      !enoughOutOfSampleEvidence
        ? "Устойчивость к издержкам не оценивается при недостаточной OOS-выборке."
        : input.costSensitivity.worstCostStressReturnPct > thresholds.minimumWorstCostStressReturnPct
          ? "Худший сценарий комиссий и проскальзывания сохраняет положительную медианную OOS-доходность."
          : "При одном из стресс-сценариев издержек медианная OOS-доходность не положительна.",
    ),
    check(
      "monte_carlo",
      enoughOutOfSampleEvidence &&
        input.monteCarlo.status === "completed" &&
        Number.isSafeInteger(input.monteCarlo.sampleTrades) &&
        input.monteCarlo.sampleTrades >= thresholds.minimumMonteCarloTrades &&
        input.monteCarlo.finalReturnPct.median !== null &&
        isFiniteNumber(input.monteCarlo.finalReturnPct.median)
        ? input.monteCarlo.finalReturnPct.median > thresholds.minimumMonteCarloMedianReturnPct ? "passed" : "failed"
        : "insufficient",
      input.monteCarlo.finalReturnPct.median !== null &&
        isFiniteNumber(input.monteCarlo.finalReturnPct.median)
        ? input.monteCarlo.finalReturnPct.median
        : null,
      "percent",
      `≥ ${thresholds.minimumMonteCarloTrades} OOS-сделок и медиана > ${thresholds.minimumMonteCarloMedianReturnPct}%`,
      !enoughOutOfSampleEvidence ||
        input.monteCarlo.status !== "completed" ||
        !Number.isSafeInteger(input.monteCarlo.sampleTrades) ||
        input.monteCarlo.sampleTrades < thresholds.minimumMonteCarloTrades
        ? "Недостаточно закрытых OOS-сделок для Monte Carlo research screen."
        : input.monteCarlo.finalReturnPct.median !== null &&
            input.monteCarlo.finalReturnPct.median > thresholds.minimumMonteCarloMedianReturnPct
          ? "Медианный результат детерминированного OOS bootstrap положителен."
          : "Медианный результат OOS bootstrap не положителен.",
    ),
    check(
      "parameter_variant_profitability",
      enoughOutOfSampleEvidence &&
        input.parameterSensitivity.scenarios.length >= thresholds.minimumParameterVariants &&
        isFiniteNumber(input.parameterSensitivity.metrics.profitableVariantsPct)
        ? input.parameterSensitivity.metrics.profitableVariantsPct >= thresholds.minimumProfitableParameterVariantsPct ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(input.parameterSensitivity.metrics.profitableVariantsPct)
        ? input.parameterSensitivity.metrics.profitableVariantsPct
        : null,
      "percent",
      `≥ ${thresholds.minimumProfitableParameterVariantsPct}% положительных вариантов (минимум ${thresholds.minimumParameterVariants})`,
      !enoughOutOfSampleEvidence ||
        input.parameterSensitivity.scenarios.length < thresholds.minimumParameterVariants
        ? "Недостаточно независимых OOS-данных или вариантов для проверки чувствительности параметров."
        : input.parameterSensitivity.metrics.profitableVariantsPct >= thresholds.minimumProfitableParameterVariantsPct
          ? "Не менее половины соседних вариантов сохраняют положительную медианную OOS-доходность."
          : "Менее половины соседних вариантов показывают положительную медианную OOS-доходность.",
    ),
    check(
      "parameter_variant_drawdown",
      enoughOutOfSampleEvidence &&
        input.parameterSensitivity.scenarios.length >= thresholds.minimumParameterVariants &&
        isFiniteNumber(input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct)
        ? input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct <= thresholds.maximumParameterVariantDrawdownPct ? "passed" : "failed"
        : "insufficient",
      isFiniteNumber(input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct)
        ? input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct
        : null,
      "percent",
      `≤ ${thresholds.maximumParameterVariantDrawdownPct}%`,
      !enoughOutOfSampleEvidence ||
        input.parameterSensitivity.scenarios.length < thresholds.minimumParameterVariants
        ? "Недостаточно независимых OOS-данных или вариантов для оценки чувствительности просадки."
        : input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct <= thresholds.maximumParameterVariantDrawdownPct
          ? "Худшая просадка соседних вариантов не превышает исследовательский лимит."
          : "Один или несколько соседних вариантов превышают лимит просадки.",
    ),
  ];

  const hasInsufficientEvidence = checks.some(item => item.status === "insufficient");
  const hasFailure = checks.some(item => item.status === "failed");
  const status = hasInsufficientEvidence
    ? "insufficient_evidence"
    : hasFailure
      ? "screening_failed"
      : "screening_passed";

  return {
    version: STRATEGY_FACTORY_ACCEPTANCE_POLICY_VERSION,
    status,
    checks,
    disclaimer: "Это заранее зафиксированный исследовательский фильтр, а не статистически откалиброванный прогноз, гарантия доходности или разрешение на продвижение стратегии. PASS не создаёт сигнал, не изменяет PAPER-счёт и не разрешает исполнение.",
    executionEligible: false,
    paperMutationEligible: false,
    promotionEligible: false,
  };
}
