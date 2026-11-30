import { randomUUID } from "node:crypto";
import {
  DEFAULT_AGENT_VOICE_PROFILES,
  agentVoiceProfileSchema,
  agentVoiceUtteranceSchema,
  type AgentVoiceSessionSnapshot,
  type AgentVoiceUtterance,
  type AgentVoiceUtteranceInput,
  type AgentVoiceProfile,
  type AgentVoiceSessionStatus,
  type OwnerVoiceCommand,
  type AgentVoiceEvent,
} from "@shared/agentVoice";

const MAX_QUEUED_UTTERANCES = 100;
const MAX_SESSIONS = 1_000;

type QueuedUtterance = AgentVoiceUtterance & { utteranceId: string };
type InternalSession = {
  sessionId: string;
  ownerId: string;
  status: AgentVoiceSessionStatus;
  profiles: AgentVoiceProfile[];
  queue: QueuedUtterance[];
  active: QueuedUtterance | null;
  interruptionVersion: number;
  createdAt: number;
  updatedAt: number;
};

export class AgentVoiceSessionError extends Error {
  constructor(readonly code: "NOT_FOUND" | "FORBIDDEN" | "INVALID_STATE" | "QUEUE_FULL" | "CAPACITY") {
    super(`Agent voice session error: ${code}`);
    this.name = "AgentVoiceSessionError";
  }
}

/**
 * Process-local session coordinator. Audio synthesis and speech recognition are
 * adapters outside this class; agent messages only pass through the coordinator.
 */
export class AgentVoiceSessionManager {
  private readonly sessions = new Map<string, InternalSession>();
  private readonly listeners = new Set<(event: AgentVoiceEvent) => void>();

  /** Subscribe to coordinator events; unsubscribe when the transport disconnects. */
  subscribe(listener: (event: AgentVoiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: AgentVoiceEvent): void {
    for (const listener of this.listeners) {
      try { listener(event); } catch { /* Observers must not break session state. */ }
    }
  }

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxSessions = MAX_SESSIONS,
    private readonly maxQueuedUtterances = MAX_QUEUED_UTTERANCES,
  ) {
    if (!Number.isSafeInteger(maxSessions) || maxSessions < 1 ||
        !Number.isSafeInteger(maxQueuedUtterances) || maxQueuedUtterances < 1) {
      throw new Error("Voice session limits must be positive safe integers");
    }
  }

  create(ownerId: string, profiles: AgentVoiceProfile[] = DEFAULT_AGENT_VOICE_PROFILES): AgentVoiceSessionSnapshot {
    const normalizedOwnerId = ownerId.trim();
    if (!normalizedOwnerId) throw new AgentVoiceSessionError("FORBIDDEN");
    if (this.sessions.size >= this.maxSessions) throw new AgentVoiceSessionError("CAPACITY");
    const session: InternalSession = {
      sessionId: randomUUID(),
      ownerId: normalizedOwnerId,
      status: "active",
      profiles: this.validateProfiles(profiles),
      queue: [],
      active: null,
      interruptionVersion: 0,
      createdAt: this.now(),
      updatedAt: this.now(),
    };
    this.sessions.set(session.sessionId, session);
    const snapshot = this.snapshot(session);
    this.emit({ type: "session.created", session: snapshot });
    return snapshot;
  }

  enqueue(ownerId: string, sessionId: string, input: AgentVoiceUtteranceInput): string {
    const session = this.getOwned(ownerId, sessionId);
    if (session.status !== "active") throw new AgentVoiceSessionError("INVALID_STATE");
    if (session.queue.length >= this.maxQueuedUtterances) throw new AgentVoiceSessionError("QUEUE_FULL");
    const utterance = agentVoiceUtteranceSchema.parse(input);
    if (!session.profiles.some(profile => profile.agentId === utterance.agentId)) {
      throw new AgentVoiceSessionError("FORBIDDEN");
    }
    const utteranceId = randomUUID();
    session.queue.push({ ...utterance, utteranceId });
    session.updatedAt = this.now();
    this.emit({ type: "utterance.queued", sessionId, utteranceId, agentId: utterance.agentId });
    return utteranceId;
  }

  claimNext(ownerId: string, sessionId: string): { utterance: QueuedUtterance; interruptionVersion: number } | null {
    const session = this.getOwned(ownerId, sessionId);
    if (session.status !== "active" || session.active || session.queue.length === 0) return null;
    session.active = session.queue.shift() ?? null;
    session.updatedAt = this.now();
    if (!session.active) return null;
    this.emit({ type: "utterance.started", sessionId, utteranceId: session.active.utteranceId, agentId: session.active.agentId, interruptionVersion: session.interruptionVersion });
    return { utterance: { ...session.active }, interruptionVersion: session.interruptionVersion };
  }

  finish(ownerId: string, sessionId: string, utteranceId: string, interruptionVersion: number): boolean {
    const session = this.getOwned(ownerId, sessionId);
    if (!session.active || session.active.utteranceId !== utteranceId ||
        session.interruptionVersion !== interruptionVersion) return false;
    const agentId = session.active.agentId;
    session.active = null;
    session.updatedAt = this.now();
    this.emit({ type: "utterance.finished", sessionId, utteranceId, agentId });
    return true;
  }

  ownerCommand(ownerId: string, sessionId: string, command: OwnerVoiceCommand): AgentVoiceSessionSnapshot {
    const session = this.getOwned(ownerId, sessionId);
    if (session.status === "stopped") throw new AgentVoiceSessionError("INVALID_STATE");
    switch (command.command) {
      case "pause":
        session.status = "paused";
        break;
      case "resume":
        session.status = "active";
        break;
      case "interrupt":
        session.interruptionVersion++;
        session.active = null;
        session.queue = [];
        break;
      case "stop":
        session.status = "stopped";
        session.interruptionVersion++;
        session.active = null;
        session.queue = [];
        break;
    }
    session.updatedAt = this.now();
    const eventType = command.command === "pause" ? "owner.paused"
      : command.command === "resume" ? "owner.resumed"
        : command.command === "interrupt" ? "owner.interrupted" : "owner.stopped";
    this.emit({ type: eventType, sessionId, interruptionVersion: session.interruptionVersion });
    return this.snapshot(session);
  }

  get(ownerId: string, sessionId: string): AgentVoiceSessionSnapshot {
    return this.snapshot(this.getOwned(ownerId, sessionId));
  }

  private getOwned(ownerId: string, sessionId: string): InternalSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new AgentVoiceSessionError("NOT_FOUND");
    if (!ownerId.trim() || session.ownerId !== ownerId.trim()) throw new AgentVoiceSessionError("FORBIDDEN");
    return session;
  }

  private validateProfiles(profiles: AgentVoiceProfile[]): AgentVoiceProfile[] {
    if (!Array.isArray(profiles) || profiles.length === 0 || profiles.length > 32) {
      throw new Error("Voice profiles must contain 1 to 32 entries");
    }
    const ids = new Set<string>();
    const voiceIds = new Set<string>();
    return profiles.map(input => {
      const profile = agentVoiceProfileSchema.parse(input);
      if (ids.has(profile.agentId)) throw new Error("Duplicate agent voice profile");
      if (voiceIds.has(profile.voiceId)) throw new Error("Each agent must have a distinct voice id");
      ids.add(profile.agentId);
      voiceIds.add(profile.voiceId);
      return profile;
    });
  }

  private snapshot(session: InternalSession): AgentVoiceSessionSnapshot {
    return {
      sessionId: session.sessionId,
      ownerId: session.ownerId,
      mode: "full",
      status: session.status,
      profiles: session.profiles.map(profile => ({ ...profile })),
      queuedCount: session.queue.length,
      activeUtteranceId: session.active?.utteranceId ?? null,
      interruptionVersion: session.interruptionVersion,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
  }
}
