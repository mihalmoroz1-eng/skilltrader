import { z } from "zod";
import { AI_AGENT_IDS } from "./agentRegistry";

export const DEVICE_BRIDGE_PROTOCOL_VERSION = 1 as const;
export const BRIDGE_MAX_MESSAGE_BYTES = 64 * 1024;
export const BRIDGE_MAX_TTL_MS = 24 * 60 * 60 * 1000;

const uuid = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const syncCategories = ["research_summary", "task_history", "paper_snapshot", "preferences", "voice_transcript"] as const;

const deviceHelloPayload = z.object({
  appVersion: z.string().min(1).max(40),
  platform: z.enum(["windows", "linux", "android"]),
  capabilities: z.array(z.enum(["local_inference", "paper", "research", "voice", "sync"])).max(5),
}).strict();

const syncEventPayload = z.object({
  category: z.enum(syncCategories),
  recordId: uuid,
  revision: z.number().int().positive(),
  contentDigest: digest,
  content: z.record(z.string(), z.unknown()),
}).strict();

const syncAckPayload = z.object({
  acknowledgedMessageId: uuid,
  accepted: z.boolean(),
  reason: z.enum(["accepted", "duplicate", "conflict", "rejected"]).optional(),
}).strict();

const taskRequestPayload = z.object({
  taskId: uuid,
  agentId: z.enum(AI_AGENT_IDS),
  taskType: z.enum(["market_analysis", "research_summary", "strategy_review", "bull_bear_debate"]),
  inputDigest: digest,
  inputSummary: z.string().max(8_000),
  requestedBudgetMs: z.number().int().min(100).max(120_000),
}).strict();

const taskStatusPayload = z.object({
  taskId: uuid,
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  resultDigest: digest.optional(),
  resultSummary: z.string().max(8_000).optional(),
}).strict();

const ownerCommandPayload = z.object({
  commandId: uuid,
  action: z.enum(["pause_compute", "resume_compute", "pause_voice", "resume_voice", "cancel_task"]),
  taskId: uuid.optional(),
  approvalNonce: uuid,
}).strict().superRefine((value, ctx) => {
  if (value.action === "cancel_task" && !value.taskId) {
    ctx.addIssue({ code: "custom", path: ["taskId"], message: "cancel_task requires taskId" });
  }
});

const voiceStatePayload = z.object({
  sessionId: uuid,
  agentId: z.enum(AI_AGENT_IDS).optional(),
  state: z.enum(["idle", "listening", "thinking", "speaking", "paused", "stopped"]),
  transcript: z.string().max(2_000).optional(),
}).strict();

export const bridgePayloadSchemas = {
  "device.hello": deviceHelloPayload,
  "sync.event": syncEventPayload,
  "sync.ack": syncAckPayload,
  "task.request": taskRequestPayload,
  "task.status": taskStatusPayload,
  "owner.command": ownerCommandPayload,
  "voice.state": voiceStatePayload,
} as const;

const baseEnvelope = {
  schemaVersion: z.literal(DEVICE_BRIDGE_PROTOCOL_VERSION),
  messageId: uuid,
  idempotencyKey: uuid,
  sourceDeviceId: uuid,
  targetDeviceId: uuid.optional(),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive().optional(),
  correlationId: uuid.optional(),
};

export const bridgeEnvelopeSchema = z.discriminatedUnion("kind", [
  z.object({ ...baseEnvelope, kind: z.literal("device.hello"), payload: deviceHelloPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("sync.event"), payload: syncEventPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("sync.ack"), payload: syncAckPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("task.request"), payload: taskRequestPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("task.status"), payload: taskStatusPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("owner.command"), payload: ownerCommandPayload }).strict(),
  z.object({ ...baseEnvelope, kind: z.literal("voice.state"), payload: voiceStatePayload }).strict(),
]).superRefine((message, ctx) => {
  if (message.expiresAt !== undefined) {
    const ttl = message.expiresAt - message.createdAt;
    if (ttl <= 0 || ttl > BRIDGE_MAX_TTL_MS) {
      ctx.addIssue({ code: "custom", path: ["expiresAt"], message: "Bridge message TTL is invalid" });
    }
  }
  if (jsonByteLength(message) > BRIDGE_MAX_MESSAGE_BYTES) {
    ctx.addIssue({ code: "custom", message: "Bridge message exceeds 64 KiB" });
  }
  if (containsForbiddenCredentialKey(message)) {
    ctx.addIssue({ code: "custom", message: "Bridge message contains a forbidden credential field" });
  }
});

export type BridgeEnvelope = z.infer<typeof bridgeEnvelopeSchema>;
export type BridgeMessageKind = BridgeEnvelope["kind"];

export function parseBridgeEnvelope(input: unknown, now = Date.now()): BridgeEnvelope {
  const message = bridgeEnvelopeSchema.parse(input);
  if (message.createdAt > now + 60_000) {
    throw new Error("Bridge message timestamp is too far in the future");
  }
  if (message.expiresAt !== undefined && message.expiresAt <= now) {
    throw new Error("Bridge message has expired");
  }
  return message;
}

function jsonByteLength(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).byteLength;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

function containsForbiddenCredentialKey(value: unknown, depth = 0): boolean {
  if (depth > 12) return true;
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((item) => containsForbiddenCredentialKey(item, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(([key, child]) =>
    /^(?:api[_-]?key|exchange[_-]?api[_-]?key|secret|password|token|authorization|private[_-]?key|exchange[_-]?credential|access[_-]?token|refresh[_-]?token|client[_-]?secret)$/iu.test(
      key.replace(/([a-z0-9])([A-Z])/gu, "$1_$2").replace(/[-\s]/gu, "_"),
    ) || containsForbiddenCredentialKey(child, depth + 1),
  );
}
