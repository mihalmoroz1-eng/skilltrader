import { describe, expect, it } from "vitest";
import { AgentVoiceSessionError, AgentVoiceSessionManager } from "../AgentVoiceSessionManager";

describe("AgentVoiceSessionManager", () => {
  it("creates a full session with an individual voice profile for every agent", () => {
    const manager = new AgentVoiceSessionManager(() => 1_000);
    const session = manager.create("owner-1");
    expect(session.mode).toBe("full");
    expect(session.status).toBe("active");
    expect(session.profiles.length).toBeGreaterThan(1);
    expect(new Set(session.profiles.map(profile => profile.voiceId)).size).toBe(session.profiles.length);
  });

  it("serializes all agent utterances through one queue", () => {
    const manager = new AgentVoiceSessionManager();
    const session = manager.create("owner-1");
    const first = manager.enqueue("owner-1", session.sessionId, { agentId: "bull", text: "Bull case" });
    manager.enqueue("owner-1", session.sessionId, { agentId: "bear", text: "Bear case" });
    const claimed = manager.claimNext("owner-1", session.sessionId);
    expect(claimed?.utterance.utteranceId).toBe(first);
    expect(manager.claimNext("owner-1", session.sessionId)).toBeNull();
    expect(manager.finish("owner-1", session.sessionId, first, claimed!.interruptionVersion)).toBe(true);
    expect(manager.claimNext("owner-1", session.sessionId)?.utterance.agentId).toBe("bear");
  });

  it("allows only the session owner to read, queue and control the session", () => {
    const manager = new AgentVoiceSessionManager();
    const session = manager.create("owner-1");
    expect(() => manager.get("owner-2", session.sessionId)).toThrow(AgentVoiceSessionError);
    expect(() => manager.enqueue("owner-2", session.sessionId, { agentId: "bull", text: "No" })).toThrow(AgentVoiceSessionError);
    expect(() => manager.ownerCommand("owner-2", session.sessionId, { command: "stop" })).toThrow(AgentVoiceSessionError);
  });

  it("pauses and resumes playback without dropping queued utterances", () => {
    const manager = new AgentVoiceSessionManager();
    const session = manager.create("owner-1");
    manager.enqueue("owner-1", session.sessionId, { agentId: "market", text: "Market overview" });
    expect(manager.ownerCommand("owner-1", session.sessionId, { command: "pause" }).status).toBe("paused");
    expect(manager.claimNext("owner-1", session.sessionId)).toBeNull();
    expect(manager.ownerCommand("owner-1", session.sessionId, { command: "resume" }).status).toBe("active");
    expect(manager.claimNext("owner-1", session.sessionId)?.utterance.agentId).toBe("market");
  });

  it("interrupts active speech, clears the queue and invalidates stale completion", () => {
    const manager = new AgentVoiceSessionManager();
    const session = manager.create("owner-1");
    const id = manager.enqueue("owner-1", session.sessionId, { agentId: "critic", text: "Review" });
    const claimed = manager.claimNext("owner-1", session.sessionId)!;
    manager.enqueue("owner-1", session.sessionId, { agentId: "risk", text: "Risk" });
    const interrupted = manager.ownerCommand("owner-1", session.sessionId, { command: "interrupt" });
    expect(interrupted.queuedCount).toBe(0);
    expect(interrupted.activeUtteranceId).toBeNull();
    expect(manager.finish("owner-1", session.sessionId, id, claimed.interruptionVersion)).toBe(false);
  });

  it("stops permanently and rejects future work", () => {
    const manager = new AgentVoiceSessionManager();
    const session = manager.create("owner-1");
    expect(manager.ownerCommand("owner-1", session.sessionId, { command: "stop" }).status).toBe("stopped");
    expect(() => manager.enqueue("owner-1", session.sessionId, { agentId: "bull", text: "No" })).toThrow(AgentVoiceSessionError);
    expect(() => manager.ownerCommand("owner-1", session.sessionId, { command: "resume" })).toThrow(AgentVoiceSessionError);
  });

  it("bounds queue size and session capacity", () => {
    const manager = new AgentVoiceSessionManager(() => 1, 1, 1);
    const session = manager.create("owner-1");
    manager.enqueue("owner-1", session.sessionId, { agentId: "bull", text: "One" });
    expect(() => manager.enqueue("owner-1", session.sessionId, { agentId: "bear", text: "Two" }))
      .toThrow(AgentVoiceSessionError);
    expect(() => manager.create("owner-2")).toThrow(AgentVoiceSessionError);
  });

  it("rejects duplicate voice profiles", () => {
    const manager = new AgentVoiceSessionManager();
    expect(() => manager.create("owner-1", [
      { agentId: "bull", voiceId: "voice-a", language: "ru-RU" },
      { agentId: "bull", voiceId: "voice-b", language: "ru-RU" },
    ])).toThrow("Duplicate agent voice profile");
  });
});


describe("AgentVoiceSessionManager event stream", () => {
  it("publishes lifecycle events in order and supports unsubscribe", () => {
    const manager = new AgentVoiceSessionManager(() => 2_000);
    const events: string[] = [];
    const unsubscribe = manager.subscribe(event => events.push(event.type));
    const session = manager.create("owner-1");
    const id = manager.enqueue("owner-1", session.sessionId, { agentId: "market", text: "Обзор рынка" });
    const claimed = manager.claimNext("owner-1", session.sessionId)!;
    manager.finish("owner-1", session.sessionId, id, claimed.interruptionVersion);
    manager.ownerCommand("owner-1", session.sessionId, { command: "pause" });
    unsubscribe();
    manager.ownerCommand("owner-1", session.sessionId, { command: "resume" });
    expect(events).toEqual([
      "session.created", "utterance.queued", "utterance.started", "utterance.finished", "owner.paused",
    ]);
  });

  it("isolates session operations from faulty event observers", () => {
    const manager = new AgentVoiceSessionManager();
    manager.subscribe(() => { throw new Error("observer failed"); });
    expect(() => manager.create("owner-1")).not.toThrow();
  });
});
