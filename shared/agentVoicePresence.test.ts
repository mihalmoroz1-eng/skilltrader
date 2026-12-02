import { describe, expect, it } from "vitest";
import { createIdleAgentVoicePresence, reduceAgentVoicePresence } from "./agentVoicePresence";
import type { AgentVoiceEvent } from "./agentVoice";

describe("agent voice presence reducer", () => {
  it("starts every registered agent in idle state", () => {
    expect(Object.values(createIdleAgentVoicePresence()).every(status => status === "idle")).toBe(true);
  });

  it("moves only the queued agent to thinking and the active speaker to speaking", () => {
    const idle = createIdleAgentVoicePresence();
    const queued: AgentVoiceEvent = {
      type: "utterance.queued", sessionId: "session-1", utteranceId: "utterance-1", agentId: "research",
    };
    const thinking = reduceAgentVoicePresence(idle, queued);
    expect(thinking.research).toBe("thinking");
    expect(thinking.market).toBe("idle");

    const started: AgentVoiceEvent = {
      type: "utterance.started", sessionId: "session-1", utteranceId: "utterance-1",
      agentId: "research", interruptionVersion: 0,
    };
    const speaking = reduceAgentVoicePresence(thinking, started);
    expect(speaking.research).toBe("speaking");
    expect(speaking.market).toBe("idle");
  });

  it("clears stale speaking states after finish, interruption and stop", () => {
    const speaking = { ...createIdleAgentVoicePresence(), bull: "speaking" as const };
    const finished: AgentVoiceEvent = {
      type: "utterance.finished", sessionId: "session-1", utteranceId: "utterance-1", agentId: "bull",
    };
    expect(reduceAgentVoicePresence(speaking, finished).bull).toBe("idle");
    expect(Object.values(reduceAgentVoicePresence(speaking, {
      type: "owner.interrupted", sessionId: "session-1", interruptionVersion: 1,
    })).every(status => status === "idle")).toBe(true);
    expect(Object.values(reduceAgentVoicePresence(speaking, {
      type: "owner.stopped", sessionId: "session-1", interruptionVersion: 2,
    })).every(status => status === "idle")).toBe(true);
  });
});
