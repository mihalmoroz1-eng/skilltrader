import { z } from "zod";
import {
  AI_AGENT_IDS,
  AI_AGENT_REGISTRY,
  type AiAgentId,
} from "./agentRegistry";

export const AGENT_MISSION_STATUSES = [
  "queued",
  "running",
  "completed",
  "rejected",
  "failed",
  "cancelled",
] as const;

export const AGENT_MISSION_FAILURE_CODES = [
  "input_rejected",
  "model_call_failed",
  "invalid_model_output",
  "call_budget_exhausted",
  "deadline_exceeded",
  "cancelled_by_owner",
] as const;

export const agentMissionSchema = z.object({
  missionId: z.string().uuid(),
  agentId: z.enum(AI_AGENT_IDS),
  stage: z.enum(["initial", "rebuttal"]).optional(),
  status: z.enum(AGENT_MISSION_STATUSES),
  attemptCount: z.number().int().min(0).max(10),
  attemptBudget: z.number().int().min(1).max(10),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  startedAt: z.number().int().nonnegative().nullable(),
  finishedAt: z.number().int().nonnegative().nullable(),
  promptVersion: z.string().trim().min(1).max(80),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  model: z.string().trim().min(1).max(120).optional(),
  resultDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  failureCode: z.enum(AGENT_MISSION_FAILURE_CODES).optional(),
}).strict().superRefine((mission, ctx) => {
  if (mission.attemptCount > mission.attemptBudget) {
    ctx.addIssue({ code: "custom", path: ["attemptCount"], message: "attemptCount cannot exceed attemptBudget" });
  }
  if (mission.updatedAt < mission.createdAt) {
    ctx.addIssue({ code: "custom", path: ["updatedAt"], message: "updatedAt cannot precede createdAt" });
  }
  if (mission.status === "queued" && (mission.startedAt !== null || mission.finishedAt !== null)) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "queued missions cannot have start or finish timestamps" });
  }
  if (mission.status === "running" && (mission.startedAt === null || mission.finishedAt !== null)) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "running missions require startedAt and no finishedAt" });
  }
  if (["completed", "rejected", "failed", "cancelled"].includes(mission.status) && mission.finishedAt === null) {
    ctx.addIssue({ code: "custom", path: ["finishedAt"], message: "terminal missions require finishedAt" });
  }
  if (mission.status === "completed" && mission.attemptCount === 0) {
    ctx.addIssue({ code: "custom", path: ["attemptCount"], message: "completed missions require at least one model call" });
  }
  if (mission.status === "failed" && !mission.failureCode) {
    ctx.addIssue({ code: "custom", path: ["failureCode"], message: "failed missions require a safe failure code" });
  }
  if (mission.status === "rejected" && mission.failureCode !== "input_rejected") {
    ctx.addIssue({ code: "custom", path: ["failureCode"], message: "rejected missions must use input_rejected" });
  }
  if (mission.status === "cancelled" && mission.failureCode !== "cancelled_by_owner") {
    ctx.addIssue({ code: "custom", path: ["failureCode"], message: "cancelled missions must use cancelled_by_owner" });
  }
});

export type AgentMissionStatus = (typeof AGENT_MISSION_STATUSES)[number];
export type AgentMissionFailureCode = (typeof AGENT_MISSION_FAILURE_CODES)[number];
export type AgentMission = z.infer<typeof agentMissionSchema>;

export type CreateAgentMissionInput = {
  missionId: string;
  agentId: AiAgentId;
  stage?: "initial" | "rebuttal";
  createdAt: number;
  sourceDigest: string;
  promptVersion?: string;
  attemptBudget?: number;
};

export type AgentMissionTransitionMetadata = {
  model?: string;
  resultDigest?: string;
  failureCode?: AgentMissionFailureCode;
};

const ALLOWED_TRANSITIONS: Record<AgentMissionStatus, readonly AgentMissionStatus[]> = {
  queued: ["running", "rejected", "cancelled"],
  running: ["completed", "failed", "cancelled"],
  completed: [],
  rejected: [],
  failed: [],
  cancelled: [],
};

function validateMission(mission: AgentMission): AgentMission {
  return agentMissionSchema.parse(mission);
}

function assertTimestamp(now: number, previous: number): void {
  if (!Number.isSafeInteger(now) || now < previous) {
    throw new Error("Agent mission timestamps must be safe, integer and monotonic");
  }
}

export function createAgentMission(input: CreateAgentMissionInput): AgentMission {
  const definition = AI_AGENT_REGISTRY[input.agentId];
  const attemptBudget = input.attemptBudget ?? definition.maxModelCallsPerRun;
  if (!Number.isInteger(attemptBudget) || attemptBudget < 1 ||
      attemptBudget > definition.maxModelCallsPerRun) {
    throw new Error("Agent mission attempt budget exceeds the agent registry policy");
  }

  return validateMission({
    missionId: input.missionId,
    agentId: input.agentId,
    ...(input.stage ? { stage: input.stage } : {}),
    status: "queued",
    attemptCount: 0,
    attemptBudget,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    startedAt: null,
    finishedAt: null,
    promptVersion: input.promptVersion ?? definition.promptVersion,
    sourceDigest: input.sourceDigest,
  });
}

export function recordAgentMissionAttempt(
  missionInput: AgentMission,
  now: number,
): AgentMission {
  const mission = validateMission(missionInput);
  assertTimestamp(now, mission.updatedAt);
  if (mission.status !== "running") {
    throw new Error("Model calls can only be recorded for running agent missions");
  }
  if (mission.attemptCount >= mission.attemptBudget) {
    throw new Error("Agent mission model-call budget exhausted");
  }

  return validateMission({
    ...mission,
    attemptCount: mission.attemptCount + 1,
    updatedAt: now,
  });
}

export function transitionAgentMission(
  missionInput: AgentMission,
  nextStatus: AgentMissionStatus,
  now: number,
  metadata: AgentMissionTransitionMetadata = {},
): AgentMission {
  const mission = validateMission(missionInput);
  assertTimestamp(now, mission.updatedAt);
  if (!ALLOWED_TRANSITIONS[mission.status].includes(nextStatus)) {
    throw new Error(`Invalid agent mission transition: ${mission.status} -> ${nextStatus}`);
  }

  if (nextStatus === "completed" && mission.attemptCount === 0) {
    throw new Error("An agent mission cannot complete without a model call");
  }
  if (nextStatus === "failed" && !metadata.failureCode) {
    throw new Error("A failed agent mission requires a safe failure code");
  }
  if (nextStatus === "rejected" && metadata.failureCode !== "input_rejected") {
    throw new Error("A rejected agent mission must use input_rejected");
  }
  if (nextStatus === "cancelled" && metadata.failureCode !== "cancelled_by_owner") {
    throw new Error("A cancelled agent mission must use cancelled_by_owner");
  }

  const next: AgentMission = {
    ...mission,
    status: nextStatus,
    updatedAt: now,
    startedAt: nextStatus === "running" ? now : mission.startedAt,
    finishedAt: ["completed", "rejected", "failed", "cancelled"].includes(nextStatus)
      ? now
      : null,
    ...(metadata.model ? { model: metadata.model } : {}),
    ...(metadata.resultDigest ? { resultDigest: metadata.resultDigest } : {}),
    ...(metadata.failureCode ? { failureCode: metadata.failureCode } : {}),
  };

  return validateMission(next);
}

export function canTransitionAgentMission(
  current: AgentMissionStatus,
  next: AgentMissionStatus,
): boolean {
  return ALLOWED_TRANSITIONS[current].includes(next);
}
