import { z } from "zod";
import { AI_AGENT_IDS } from "./agentRegistry";

export const AGENT_VOICE_MODE = "full" as const;
export const AGENT_VOICE_PROFILE_IDS = AI_AGENT_IDS;

export const agentVoiceProfileSchema = z.object({
  agentId: z.enum(AI_AGENT_IDS),
  voiceId: z.string().trim().min(1).max(80),
  language: z.string().trim().min(2).max(16),
}).strict();

export const agentVoiceUtteranceSchema = z.object({
  agentId: z.enum(AI_AGENT_IDS),
  text: z.string().trim().min(1).max(4_000),
  language: z.string().trim().min(2).max(16).default("ru-RU"),
  correlationId: z.string().uuid().optional(),
}).strict();

export const ownerVoiceCommandSchema = z.discriminatedUnion("command", [
  z.object({ command: z.literal("pause") }).strict(),
  z.object({ command: z.literal("resume") }).strict(),
  z.object({ command: z.literal("interrupt") }).strict(),
  z.object({ command: z.literal("stop") }).strict(),
]);

export type AgentVoiceProfile = z.infer<typeof agentVoiceProfileSchema>;
export type AgentVoiceUtteranceInput = z.input<typeof agentVoiceUtteranceSchema>;
export type AgentVoiceUtterance = z.output<typeof agentVoiceUtteranceSchema>;
export type OwnerVoiceCommand = z.infer<typeof ownerVoiceCommandSchema>;
export type AgentVoiceSessionStatus = "active" | "paused" | "stopped";

export type AgentVoiceSessionSnapshot = {
  sessionId: string;
  ownerId: string;
  mode: typeof AGENT_VOICE_MODE;
  status: AgentVoiceSessionStatus;
  profiles: AgentVoiceProfile[];
  queuedCount: number;
  activeUtteranceId: string | null;
  interruptionVersion: number;
  createdAt: number;
  updatedAt: number;
};

export type AgentVoiceEvent =
  | { type: "session.created"; session: AgentVoiceSessionSnapshot }
  | { type: "utterance.queued"; sessionId: string; utteranceId: string; agentId: AgentVoiceUtterance["agentId"] }
  | { type: "utterance.started"; sessionId: string; utteranceId: string; agentId: AgentVoiceUtterance["agentId"]; interruptionVersion: number }
  | { type: "utterance.finished"; sessionId: string; utteranceId: string; agentId: AgentVoiceUtterance["agentId"] }
  | { type: "owner.paused" | "owner.resumed" | "owner.interrupted" | "owner.stopped"; sessionId: string; interruptionVersion: number };

export const DEFAULT_AGENT_VOICE_PROFILES: AgentVoiceProfile[] = AI_AGENT_IDS.map((agentId, index) => ({
  agentId,
  voiceId: `agent-voice-${index + 1}`,
  language: "ru-RU",
}));
