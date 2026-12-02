import { AI_AGENT_IDS, type AiAgentId } from "./agentRegistry";
import type { AgentVoiceEvent } from "./agentVoice";

export type AgentVoicePresenceStatus = "idle" | "thinking" | "speaking";
export type AgentVoicePresence = Record<AiAgentId, AgentVoicePresenceStatus>;

export function createIdleAgentVoicePresence(): AgentVoicePresence {
  return Object.fromEntries(AI_AGENT_IDS.map(agentId => [agentId, "idle"])) as AgentVoicePresence;
}

/** Pure reducer for coordinator events; the coordinator remains the sole source of truth. */
export function reduceAgentVoicePresence(
  current: AgentVoicePresence,
  event: AgentVoiceEvent,
): AgentVoicePresence {
  switch (event.type) {
    case "session.created":
    case "owner.interrupted":
    case "owner.stopped":
      return createIdleAgentVoicePresence();
    case "utterance.queued":
      return current[event.agentId] === "speaking"
        ? current
        : { ...current, [event.agentId]: "thinking" };
    case "utterance.started":
      return Object.fromEntries(AI_AGENT_IDS.map(agentId => [
        agentId,
        agentId === event.agentId ? "speaking" : "idle",
      ])) as AgentVoicePresence;
    case "utterance.finished":
      return { ...current, [event.agentId]: "idle" };
    case "owner.paused":
    case "owner.resumed":
      return current;
  }
}
