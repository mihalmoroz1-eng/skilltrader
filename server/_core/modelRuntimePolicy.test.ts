import { describe, expect, it } from "vitest";
import {
  resolveLocalModelRole,
  selectRuntimePlan,
  type RuntimeProbe,
} from "./modelRuntimePolicy";

const desktopProbe: RuntimeProbe = {
  target: "desktop",
  totalMemoryGb: 16,
  availableMemoryGb: 8,
  cpuCores: 6,
  arm64: false,
  batterySaver: false,
  thermalState: "nominal",
};

const androidProbe: RuntimeProbe = {
  target: "android",
  totalMemoryGb: 8,
  availableMemoryGb: 4,
  cpuCores: 8,
  arm64: true,
  batterySaver: false,
  thermalState: "nominal",
};

describe("local model runtime policy", () => {
  it("selects one-resident-at-a-time Ollama models for a balanced PC", () => {
    expect(selectRuntimePlan(desktopProbe)).toMatchObject({
      profile: "balanced",
      engine: "ollama",
      models: { primary: "deepseek-r1:8b", critic: "qwen3:8b" },
      inferenceEnabled: true,
      maxConcurrentGenerations: 1,
      maxContextTokens: 4096,
      maxCompletionTokens: 512,
      unloadBetweenRoles: true,
    });
  });

  it("selects compact llama.cpp artifacts for a balanced ARM64 Android device", () => {
    expect(selectRuntimePlan(androidProbe)).toMatchObject({
      profile: "balanced",
      engine: "llama.cpp",
      models: {
        primary: "deepseek-r1-distill-qwen-1.5b-gguf",
        critic: "qwen3-1.7b-gguf",
      },
      modelArtifactsRequired: true,
      inferenceEnabled: true,
      maxConcurrentGenerations: 1,
      maxContextTokens: 2048,
      maxCompletionTokens: 256,
      unloadBetweenRoles: true,
    });
  });

  it("pauses inference instead of loading 8B models on a low-memory PC", () => {
    expect(selectRuntimePlan({
      ...desktopProbe,
      totalMemoryGb: 8,
      availableMemoryGb: 5,
    })).toMatchObject({
      profile: "paused",
      inferenceEnabled: false,
      pauseReason: "insufficient_memory",
      models: { primary: null, critic: null },
    });
  });

  it("pauses inference on low-memory or non-ARM64 Android devices", () => {
    expect(selectRuntimePlan({
      ...androidProbe,
      totalMemoryGb: 4,
      availableMemoryGb: 2,
    })).toMatchObject({ inferenceEnabled: false, pauseReason: "insufficient_memory" });

    expect(selectRuntimePlan({
      ...androidProbe,
      arm64: false,
    })).toMatchObject({ inferenceEnabled: false, pauseReason: "unsupported_architecture" });
  });

  it("pauses Android inference during battery saver or serious thermal pressure", () => {
    expect(selectRuntimePlan({ ...androidProbe, batterySaver: true }))
      .toMatchObject({ inferenceEnabled: false, pauseReason: "battery_saver" });

    expect(selectRuntimePlan({ ...desktopProbe, thermalState: "serious" }))
      .toMatchObject({ inferenceEnabled: false, pauseReason: "thermal_pressure" });
  });

  it("rejects malformed resource probes", () => {
    expect(() => selectRuntimePlan({ ...desktopProbe, availableMemoryGb: 20 }))
      .toThrow(RangeError);
    expect(() => selectRuntimePlan({ ...desktopProbe, cpuCores: 0 }))
      .toThrow(RangeError);
  });

  it("routes only the configured critic name to the critic role", () => {
    expect(resolveLocalModelRole("qwen3:8b", "deepseek-r1:8b", "qwen3:8b"))
      .toEqual({ role: "critic", model: "qwen3:8b" });
    expect(resolveLocalModelRole("gpt-6-luna", "deepseek-r1:8b", "qwen3:8b"))
      .toEqual({ role: "primary", model: "deepseek-r1:8b" });
    expect(resolveLocalModelRole(undefined, "deepseek-r1:8b", "qwen3:8b"))
      .toEqual({ role: "primary", model: "deepseek-r1:8b" });
  });

  it("does not permit an empty configured model", () => {
    expect(() => resolveLocalModelRole(undefined, " ", "qwen3:8b"))
      .toThrow("Both local primary and critic model names must be configured");
  });
});
