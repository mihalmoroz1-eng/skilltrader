import { describe, expect, it } from "vitest";
import {
  evaluateStrategyAcceptancePolicy,
  STRATEGY_FACTORY_ACCEPTANCE_POLICY_VERSION,
  STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS,
  type StrategyFactoryAcceptancePolicyInput,
} from "../core/StrategyFactoryAcceptancePolicy";

function sufficientResearchInput(): StrategyFactoryAcceptancePolicyInput {
  return {
    walkForward: {
      metrics: {
        totalValidationTrades: 36,
        windowCount: 3,
        medianValidationReturnPct: 1.4,
        positiveValidationWindowPct: 66.66666666666666,
        positiveValidationWindows: 2,
        worstValidationDrawdownPct: 18,
      },
    },
    costSensitivity: { worstCostStressReturnPct: 0.25 },
    monteCarlo: {
      status: "completed",
      sampleTrades: 36,
      finalReturnPct: { median: 2.1 },
    },
    parameterSensitivity: {
      scenarios: ["variant-a", "variant-b", "variant-c"],
      metrics: {
        profitableVariantsPct: 66.6667,
        worstVariantOutOfSampleDrawdownPct: 24,
      },
    },
  };
}

describe("StrategyFactoryAcceptancePolicy", () => {
  it("passes only when every predeclared research check is satisfied", () => {
    const result = evaluateStrategyAcceptancePolicy(sufficientResearchInput());

    expect(result.version).toBe(STRATEGY_FACTORY_ACCEPTANCE_POLICY_VERSION);
    expect(result.status).toBe("screening_passed");
    expect(result.checks).toHaveLength(9);
    expect(result.checks.every(item => item.status === "passed")).toBe(true);
    expect(result.executionEligible).toBe(false);
    expect(result.paperMutationEligible).toBe(false);
    expect(result.promotionEligible).toBe(false);
    expect(result.disclaimer).toContain("разрешение на продвижение стратегии");
  });

  it("fails a sufficiently sampled strategy when any risk or robustness threshold is breached", () => {
    const input = sufficientResearchInput();
    input.walkForward.metrics.medianValidationReturnPct = -0.1;
    input.walkForward.metrics.positiveValidationWindowPct = 33.33333333333333;
    input.walkForward.metrics.positiveValidationWindows = 1;
    input.walkForward.metrics.worstValidationDrawdownPct = 31;
    input.costSensitivity.worstCostStressReturnPct = -0.05;
    input.monteCarlo.finalReturnPct.median = -1;
    input.parameterSensitivity.metrics.profitableVariantsPct = 25;
    input.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct = 35;

    const result = evaluateStrategyAcceptancePolicy(input);

    expect(result.status).toBe("screening_failed");
    expect(result.checks.filter(item => item.status === "failed").length).toBeGreaterThanOrEqual(7);
    expect(result.checks.every(item => item.status !== "insufficient")).toBe(true);
    expect(result.executionEligible).toBe(false);
    expect(result.paperMutationEligible).toBe(false);
    expect(result.promotionEligible).toBe(false);
  });

  it("returns insufficient_evidence rather than a pass when OOS samples or windows are too small", () => {
    const input = sufficientResearchInput();
    input.walkForward.metrics.totalValidationTrades = 12;
    input.walkForward.metrics.windowCount = 2;
    input.monteCarlo.status = "insufficient_sample";
    input.monteCarlo.sampleTrades = 12;
    input.monteCarlo.finalReturnPct.median = null;

    const result = evaluateStrategyAcceptancePolicy(input);

    expect(result.status).toBe("insufficient_evidence");
    expect(result.checks.find(item => item.key === "oos_trade_count")?.status).toBe("insufficient");
    expect(result.checks.find(item => item.key === "oos_window_count")?.status).toBe("insufficient");
    expect(result.checks.find(item => item.key === "monte_carlo")?.status).toBe("insufficient");
  });

  it("uses fixed, versioned thresholds instead of fitting them to the evaluated sample", () => {
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.minimumOutOfSampleTrades).toBe(30);
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.minimumOutOfSampleWindows).toBe(3);
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.minimumPositiveOutOfSampleWindowsNumerator).toBe(2);
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.minimumPositiveOutOfSampleWindowsDenominator).toBe(3);
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.maximumWorstOutOfSampleDrawdownPct).toBe(30);
    expect(STRATEGY_FACTORY_ACCEPTANCE_THRESHOLDS.minimumProfitableParameterVariantsPct).toBe(50);
  });

  it("does not pass non-finite return or drawdown metrics", () => {
    const input = sufficientResearchInput();
    input.walkForward.metrics.medianValidationReturnPct = Number.NaN;
    input.walkForward.metrics.worstValidationDrawdownPct = Number.POSITIVE_INFINITY;

    const result = evaluateStrategyAcceptancePolicy(input);

    expect(result.status).toBe("insufficient_evidence");
    expect(result.checks.find(item => item.key === "median_oos_return")?.status).toBe("insufficient");
    expect(result.checks.find(item => item.key === "worst_oos_drawdown")?.status).toBe("insufficient");
  });
});
