export type RuntimeTarget = "desktop" | "android";
export type ThermalState = "nominal" | "fair" | "serious" | "critical" | "unknown";

export type RuntimeProbe = {
  target: RuntimeTarget;
  totalMemoryGb: number;
  availableMemoryGb: number;
  cpuCores: number;
  arm64: boolean;
  batterySaver: boolean;
  thermalState: ThermalState;
};

export type AgentModelRole = "primary" | "critic";

export type RuntimePlan = {
  target: RuntimeTarget;
  profile: "balanced" | "low_memory" | "unsupported" | "paused";
  engine: "ollama" | "llama.cpp";
  models: Record<AgentModelRole, string | null>;
  modelArtifactsRequired: boolean;
  inferenceEnabled: boolean;
  pauseReason?: "unsupported_architecture" | "insufficient_memory" | "insufficient_cpu" | "battery_saver" | "thermal_pressure";
  maxConcurrentGenerations: 1;
  maxContextTokens: number;
  maxCompletionTokens: number;
  debateEnabledByDefault: false;
  unloadBetweenRoles: true;
};

const isFinitePositive = (value: number): boolean =>
  Number.isFinite(value) && value > 0;

function validateProbe(probe: RuntimeProbe): void {
  if (!isFinitePositive(probe.totalMemoryGb) ||
      !isFinitePositive(probe.availableMemoryGb) ||
      !Number.isInteger(probe.cpuCores) ||
      probe.cpuCores < 1 ||
      probe.availableMemoryGb > probe.totalMemoryGb) {
    throw new RangeError("Runtime resource probe contains invalid memory or CPU values");
  }
}

function pausedPlan(
  target: RuntimeTarget,
  reason: NonNullable<RuntimePlan["pauseReason"]>,
): RuntimePlan {
  return {
    target,
    profile: "paused",
    engine: target === "desktop" ? "ollama" : "llama.cpp",
    models: { primary: null, critic: null },
    modelArtifactsRequired: target === "android",
    inferenceEnabled: false,
    pauseReason: reason,
    maxConcurrentGenerations: 1,
    maxContextTokens: target === "desktop" ? 4096 : 2048,
    maxCompletionTokens: target === "desktop" ? 512 : 256,
    debateEnabledByDefault: false,
    unloadBetweenRoles: true,
  };
}

/**
 * Deterministic device policy. It selects a supported model family only when
 * the device clears conservative memory/CPU gates; it never downloads weights
 * or falls back to a hosted provider.
 */
export function selectRuntimePlan(probe: RuntimeProbe): RuntimePlan {
  validateProbe(probe);

  if (probe.target === "android" && !probe.arm64) {
    return pausedPlan("android", "unsupported_architecture");
  }

  const isDesktop = probe.target === "desktop";
  const minimumTotalMemory = isDesktop ? 16 : 6;
  const minimumAvailableMemory = isDesktop ? 6 : 3.5;

  if (probe.totalMemoryGb < minimumTotalMemory ||
      probe.availableMemoryGb < minimumAvailableMemory) {
    return pausedPlan(probe.target, "insufficient_memory");
  }

  if (probe.cpuCores < 4) {
    return pausedPlan(probe.target, "insufficient_cpu");
  }

  if (probe.thermalState === "serious" ||
      probe.thermalState === "critical") {
    return pausedPlan(probe.target, "thermal_pressure");
  }

  if (!isDesktop && probe.batterySaver) {
    return pausedPlan("android", "battery_saver");
  }

  return {
    target: probe.target,
    profile: "balanced",
    engine: isDesktop ? "ollama" : "llama.cpp",
    models: isDesktop
      ? { primary: "deepseek-r1:8b", critic: "qwen3:8b" }
      : {
          primary: "deepseek-r1-distill-qwen-1.5b-gguf",
          critic: "qwen3-1.7b-gguf",
        },
    modelArtifactsRequired: !isDesktop,
    inferenceEnabled: true,
    maxConcurrentGenerations: 1,
    maxContextTokens: isDesktop ? 4096 : 2048,
    maxCompletionTokens: isDesktop ? 512 : 256,
    debateEnabledByDefault: false,
    unloadBetweenRoles: true,
  };
}

/** Map the existing LLM call contract to one of the two configured local roles. */
export function resolveLocalModelRole(
  requestedModel: string | undefined,
  primaryModel: string,
  criticModel: string,
): { role: AgentModelRole; model: string } {
  const primary = primaryModel.trim();
  const critic = criticModel.trim();
  if (!primary || !critic) {
    throw new Error("Both local primary and critic model names must be configured");
  }

  return requestedModel?.trim() === critic
    ? { role: "critic", model: critic }
    : { role: "primary", model: primary };
}
