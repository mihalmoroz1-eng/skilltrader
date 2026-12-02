import { z } from "zod";
import { AI_AGENT_IDS } from "./agentRegistry";

export const AGENT_WORKER_PROTOCOL_VERSION = 1 as const;
export const AGENT_WORKER_TASKS = [
  "research_summary",
  "quant_feature_evaluation",
  "strategy_backtest",
] as const;

const MAX_WORKER_INPUT_BYTES = 256 * 1024;
const MAX_WORKER_OUTPUT_BYTES = 256 * 1024;

function jsonByteLength(value: unknown): number {
  try { return new TextEncoder().encode(JSON.stringify(value)).byteLength; } catch { return Number.MAX_SAFE_INTEGER; }
}

function containsForbiddenCredentialKey(value: unknown, depth = 0): boolean {
  // Fail closed on excessive nesting: stopping traversal must never turn a
  // deeply hidden credential into an accepted payload.
  if (depth > 12) return true;
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some(item => containsForbiddenCredentialKey(item, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(([key, child]) =>
    /^(?:api[_-]?key|exchange[_-]?api[_-]?key|secret|password|token|authorization|private[_-]?key|exchange[_-]?credential|access[_-]?token|refresh[_-]?token|client[_-]?secret)$/iu.test(key.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").replace(/[-\s]/gu, "_")) ||
    containsForbiddenCredentialKey(child, depth + 1),
  );
}

export const agentWorkerRequestSchema = z.object({
  protocolVersion: z.literal(AGENT_WORKER_PROTOCOL_VERSION),
  requestId: z.string().uuid(),
  agentId: z.enum(AI_AGENT_IDS),
  task: z.enum(AGENT_WORKER_TASKS),
  deadlineAt: z.number().int().positive(),
  inputDigest: z.string().regex(/^[a-f0-9]{64}$/),
  input: z.record(z.string(), z.unknown()),
}).strict().superRefine((request, ctx) => {
  if (jsonByteLength(request.input) > MAX_WORKER_INPUT_BYTES) {
    ctx.addIssue({ code: "custom", path: ["input"], message: "Worker input exceeds 256 KiB" });
  }
  if (containsForbiddenCredentialKey(request.input)) {
    ctx.addIssue({ code: "custom", path: ["input"], message: "Worker input contains a forbidden credential field" });
  }
});

export const agentWorkerResponseSchema = z.object({
  protocolVersion: z.literal(AGENT_WORKER_PROTOCOL_VERSION),
  requestId: z.string().uuid(),
  status: z.enum(["completed", "rejected"]),
  outputDigest: z.string().regex(/^[a-f0-9]{64}$/),
  output: z.record(z.string(), z.unknown()),
  warnings: z.array(z.string().max(240)).max(10),
}).strict().superRefine((response, ctx) => {
  if (jsonByteLength(response.output) > MAX_WORKER_OUTPUT_BYTES) {
    ctx.addIssue({ code: "custom", path: ["output"], message: "Worker output exceeds 256 KiB" });
  }
  if (containsForbiddenCredentialKey(response.output)) {
    ctx.addIssue({ code: "custom", path: ["output"], message: "Worker output contains a forbidden credential field" });
  }
});

export type AgentWorkerRequest = z.infer<typeof agentWorkerRequestSchema>;
export type AgentWorkerResponse = z.infer<typeof agentWorkerResponseSchema>;

