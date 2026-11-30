import { describe, expect, it } from "vitest";
import {
  AI_AGENT_IDS,
  AI_AGENT_REGISTRY,
  createMarketIntelligenceCallPlan,
  getAgentRegistryEntry,
} from "@shared/agentRegistry";
import {
  canTransitionAgentMission,
  createAgentMission,
  recordAgentMissionAttempt,
  transitionAgentMission,
} from "@shared/agentMissions";

const SOURCE_DIGEST = "a".repeat(64);
const RESULT_DIGEST = "b".repeat(64);
const MISSION_ID = "a7a4f874-a76d-4c28-9a40-8e9c6fb65e1b";

describe("AI agent registry", () => {
  it("defines unique registered roles with explicit public-data-only capabilities", () => {
    expect(new Set(AI_AGENT_IDS).size).toBe(AI_AGENT_IDS.length);
    for (const agentId of AI_AGENT_IDS) {
      const agent = getAgentRegistryEntry(agentId);
      expect(agent.maxModelCallsPerRun).toBe(agentId === "bull" || agentId === "bear" ? 2 : 1);
      expect(agent.maxRetries).toBe(0);
      expect(agent.timeoutMs).toBeGreaterThan(0);
      expect(agent.maxCompletionTokens).toBeGreaterThan(0);
      expect(agent.toolsAllowed).toBe(false);
      expect(agent.privateAccountDataAllowed).toBe(false);
      expect(agent.exchangeDataAccess).toBe("public_read_only");
      expect(agent.tradeSignalAuthority).toBe(false);
      expect(agent.paperMutationAuthority).toBe(false);
      expect(agent.liveExecutionAuthority).toBe(false);
    }
    expect(AI_AGENT_REGISTRY.research.group).toBe("research");
  });

  it("plans exactly four core calls or eight calls with an explicitly requested hybrid debate", () => {
    const basePlan = createMarketIntelligenceCallPlan();
    expect(basePlan.agentIds).toEqual(["market", "strategy", "risk", "critic"]);
    expect(basePlan.modelCallBudget).toBe(4);
    expect(basePlan.maxRetries).toBe(0);

    const debatePlan = createMarketIntelligenceCallPlan(true);
    expect(debatePlan.agentIds).toEqual(["market", "strategy", "risk", "bull", "bear", "critic"]);
    expect(debatePlan.modelCallBudget).toBe(8);
    expect(debatePlan.modelCallBudget).toBeLessThanOrEqual(8);
  });
});

describe("agent mission lifecycle", () => {
  it("creates a queued mission and completes only after a bounded model call", () => {
    const queued = createAgentMission({
      missionId: MISSION_ID,
      agentId: "market",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
    });

    expect(queued.status).toBe("queued");
    expect(queued.attemptCount).toBe(0);
    expect(queued.attemptBudget).toBe(1);
    expect(queued.startedAt).toBeNull();
    expect(queued.finishedAt).toBeNull();

    const running = transitionAgentMission(queued, "running", 110);
    const attempted = recordAgentMissionAttempt(running, 111);
    const completed = transitionAgentMission(attempted, "completed", 120, {
      model: "test-model",
      resultDigest: RESULT_DIGEST,
    });

    expect(completed.status).toBe("completed");
    expect(completed.attemptCount).toBe(1);
    expect(completed.startedAt).toBe(110);
    expect(completed.finishedAt).toBe(120);
    expect(completed.model).toBe("test-model");
    expect(completed.resultDigest).toBe(RESULT_DIGEST);
  });

  it("rejects illegal transitions, repeated calls and terminal-state mutation", () => {
    const queued = createAgentMission({
      missionId: MISSION_ID,
      agentId: "bull",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
      attemptBudget: 1,
    });

    expect(() => transitionAgentMission(queued, "completed", 101)).toThrow();
    const running = transitionAgentMission(queued, "running", 101);
    const attempted = recordAgentMissionAttempt(running, 102);
    expect(() => recordAgentMissionAttempt(attempted, 103)).toThrow(/budget exhausted/i);

    const completed = transitionAgentMission(attempted, "completed", 104);
    expect(() => transitionAgentMission(completed, "failed", 105, {
      failureCode: "model_call_failed",
    })).toThrow(/invalid agent mission transition/i);
    expect(canTransitionAgentMission("completed", "running")).toBe(false);
  });

  it("requires safe failure codes and distinguishes rejected input from failed execution", () => {
    const queued = createAgentMission({
      missionId: MISSION_ID,
      agentId: "research",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
    });

    const rejected = transitionAgentMission(queued, "rejected", 101, {
      failureCode: "input_rejected",
    });
    expect(rejected.status).toBe("rejected");
    expect(rejected.attemptCount).toBe(0);
    expect(() => transitionAgentMission(queued, "rejected", 101)).toThrow();

    const running = transitionAgentMission(queued, "running", 102);
    const attempted = recordAgentMissionAttempt(running, 103);
    const failed = transitionAgentMission(attempted, "failed", 104, {
      failureCode: "invalid_model_output",
    });
    expect(failed.status).toBe("failed");
    expect(failed.failureCode).toBe("invalid_model_output");
  });

  it("enforces monotonic timestamps and registry-defined call budgets", () => {
    expect(() => createAgentMission({
      missionId: MISSION_ID,
      agentId: "market",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
      attemptBudget: 2,
    })).toThrow(/exceeds the agent registry policy/i);

    const queued = createAgentMission({
      missionId: MISSION_ID,
      agentId: "market",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
    });
    expect(() => transitionAgentMission(queued, "running", 99)).toThrow(/monotonic/i);
    expect(() => createAgentMission({
      missionId: "not-a-uuid",
      agentId: "market",
      createdAt: 100,
      sourceDigest: SOURCE_DIGEST,
    })).toThrow();
  });
});
