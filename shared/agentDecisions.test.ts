import { describe, expect, it } from "vitest";
import {
  agentDecisionConsensusSchema,
  agentDecisionProposalCreateSchema,
} from "./agentDecisions";

const coreVotes = [
  { agentId: "market", vote: "approve", confidenceBps: 8_000, rationale: "Market evidence is valid." },
  { agentId: "strategy", vote: "approve", confidenceBps: 7_500, rationale: "Strategy context is consistent." },
  { agentId: "risk", vote: "approve", confidenceBps: 9_000, rationale: "Deterministic risk constraints pass." },
  { agentId: "critic", vote: "approve", confidenceBps: 8_500, rationale: "No unsupported claims detected." },
] as const;

describe("agent decision consensus", () => {
  it("accepts the four core-agent quorum", () => {
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: coreVotes,
      dissentSummary: "",
    }).success).toBe(true);
  });

  it("requires every core agent to participate in an approval", () => {
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: coreVotes.filter(vote => vote.agentId !== "critic"),
      dissentSummary: "",
    }).success).toBe(false);
  });

  it("requires at least three core approvals including Risk and Critic", () => {
    const weakVotes = coreVotes.map(vote =>
      vote.agentId === "market" ? { ...vote, vote: "reject" as const } : vote,
    );
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: weakVotes,
      dissentSummary: "Market agent disagrees.",
    }).success).toBe(true);

    const riskRejected = coreVotes.map(vote =>
      vote.agentId === "risk" ? { ...vote, vote: "reject" as const } : vote,
    );
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: riskRejected,
      dissentSummary: "Risk agent rejects.",
    }).success).toBe(false);
  });

  it("rejects duplicate agent votes and unsupported approval verdicts", () => {
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: [...coreVotes, coreVotes[0]],
      dissentSummary: "",
    }).success).toBe(false);
    expect(agentDecisionConsensusSchema.safeParse({
      verdict: "approve",
      votes: coreVotes.map(vote => ({ ...vote, vote: "abstain" as const })),
      dissentSummary: "",
    }).success).toBe(false);
  });

  it("does not allow an agent-rejected decision into the owner approval queue", () => {
    expect(agentDecisionProposalCreateSchema.safeParse({
      runId: "f3a5bd26-1a1e-4e8d-a5a2-f4a4b83a6f2a",
      actionType: "paper_open_position",
      payload: { symbol: "BTCUSDT", quantity: "0.001" },
      rationale: "Validated paper proposal.",
      consensus: {
        verdict: "reject",
        votes: coreVotes,
        dissentSummary: "Rejected by the collective.",
      },
      idempotencyKey: "decision-run-00000001",
      expiresInSeconds: 900,
    }).success).toBe(false);
  });
});
