import { z } from "zod";
import { AI_AGENT_IDS } from "./agentRegistry";

export const AGENT_PROTOCOL_VERSION = 1 as const;
export const AGENT_PROTOCOL_MAX_MESSAGE_BYTES = 64 * 1024;
export const AGENT_PROTOCOL_MAX_TTL_MS = 24 * 60 * 60 * 1_000;
export const AGENT_PROTOCOL_MAX_CLOCK_SKEW_MS = 60 * 1_000;

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const deviceIdSchema = z.string().trim().min(8).max(128);
const promptVersionSchema = z.string().trim().min(1).max(80);
const safeTimestampSchema = z.number().int().safe().nonnegative();

const envelopeSchema = z.object({
  protocolVersion: z.literal(AGENT_PROTOCOL_VERSION),
  messageId: z.string().uuid(),
  correlationId: z.string().uuid(),
  senderDeviceId: deviceIdSchema,
  senderPlatform: z.enum(["desktop", "android"]),
  sentAtMs: safeTimestampSchema,
  expiresAtMs: safeTimestampSchema,
}).strict();

const missionDispatchSchema = envelopeSchema.extend({
  type: z.literal("mission.dispatch"),
  body: z.object({
    missionId: z.string().uuid(),
    agentId: z.enum(AI_AGENT_IDS),
    stage: z.enum(["initial", "rebuttal"]).optional(),
    promptVersion: promptVersionSchema,
    sourceDigest: digestSchema,
    deadlineAtMs: safeTimestampSchema,
    modelCallBudget: z.number().int().min(1).max(2),
    input: z.record(z.string(), z.unknown()),
  }).strict(),
});

const missionResultSchema = envelopeSchema.extend({
  type: z.literal("mission.result"),
  body: z.object({
    missionId: z.string().uuid(),
    status: z.enum(["completed", "failed", "cancelled"]),
    resultDigest: digestSchema.optional(),
    failureCode: z.enum([
      "model_call_failed",
      "invalid_model_output",
      "call_budget_exhausted",
      "deadline_exceeded",
      "cancelled_by_owner",
    ]).optional(),
  }).strict().superRefine((body, ctx) => {
    if (body.status === "completed" && !body.resultDigest) {
      ctx.addIssue({ code: "custom", path: ["resultDigest"], message: "Completed results require a result digest" });
    }
    if (body.status === "failed" && !body.failureCode) {
      ctx.addIssue({ code: "custom", path: ["failureCode"], message: "Failed results require a failure code" });
    }
    if (body.status === "cancelled" && body.failureCode !== "cancelled_by_owner") {
      ctx.addIssue({ code: "custom", path: ["failureCode"], message: "Cancelled results must use cancelled_by_owner" });
    }
  }),
});

const missionCancelSchema = envelopeSchema.extend({
  type: z.literal("mission.cancel"),
  body: z.object({
    missionId: z.string().uuid(),
    reason: z.literal("owner_requested"),
  }).strict(),
});

const deviceHeartbeatSchema = envelopeSchema.extend({
  type: z.literal("device.heartbeat"),
  body: z.object({
    capabilities: z.array(z.enum([
      "local_llm",
      "voice_input",
      "voice_output",
      "offline_market_cache",
    ])).max(4),
    activeModelId: z.string().trim().min(1).max(128).optional(),
    availableMemoryMb: z.number().int().min(0).max(1_048_576).optional(),
    batteryPercent: z.number().int().min(0).max(100).optional(),
  }).strict(),
});

export const agentProtocolMessageSchema = z.discriminatedUnion("type", [
  missionDispatchSchema,
  missionResultSchema,
  missionCancelSchema,
  deviceHeartbeatSchema,
]);

export type AgentProtocolMessage = z.infer<typeof agentProtocolMessageSchema>;
export type AgentProtocolMessageType = AgentProtocolMessage["type"];

export type AgentProtocolValidationCode =
  | "invalid_message"
  | "message_too_large"
  | "invalid_time_window"
  | "message_expired"
  | "dispatch_deadline_outside_envelope";

export class AgentProtocolValidationError extends Error {
  constructor(readonly code: AgentProtocolValidationCode) {
    super(`Agent protocol validation failed: ${code}`);
    this.name = "AgentProtocolValidationError";
  }
}

/**
 * Validates untrusted wire data before it reaches a mission queue or model runtime.
 * The protocol intentionally carries no credentials, exchange keys, or live-order commands.
 */
export function parseAgentProtocolMessage(
  input: unknown,
  nowMs = Date.now(),
): AgentProtocolMessage {
  const parsed = agentProtocolMessageSchema.safeParse(input);
  if (!parsed.success) {
    throw new AgentProtocolValidationError("invalid_message");
  }

  const message = parsed.data;
  let serialized: string;
  try {
    serialized = JSON.stringify(message);
  } catch {
    throw new AgentProtocolValidationError("invalid_message");
  }
  if (new TextEncoder().encode(serialized).byteLength > AGENT_PROTOCOL_MAX_MESSAGE_BYTES) {
    throw new AgentProtocolValidationError("message_too_large");
  }

  if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
      message.sentAtMs > nowMs + AGENT_PROTOCOL_MAX_CLOCK_SKEW_MS ||
      message.expiresAtMs <= message.sentAtMs ||
      message.expiresAtMs - message.sentAtMs > AGENT_PROTOCOL_MAX_TTL_MS) {
    throw new AgentProtocolValidationError("invalid_time_window");
  }

  if (message.expiresAtMs <= nowMs) {
    throw new AgentProtocolValidationError("message_expired");
  }

  if (message.type === "mission.dispatch" &&
      (message.body.deadlineAtMs <= nowMs ||
       message.body.deadlineAtMs > message.expiresAtMs)) {
    throw new AgentProtocolValidationError("dispatch_deadline_outside_envelope");
  }

  return message;
}
