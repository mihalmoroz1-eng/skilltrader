import { z } from "zod";
import { AI_AGENT_IDS, MARKET_INTELLIGENCE_CORE_AGENT_IDS } from "./agentRegistry";

export const decisionActionTypes = [
  "paper_open_position", "paper_close_position", "strategy_change", "risk_limit_change",
] as const;
export const decisionStatuses = [
  "pending", "approved", "rejected", "expired", "executing", "executed", "failed",
] as const;
export const agentDecisionConsensusSchema = z.object({
  verdict: z.enum(["approve", "reject", "insufficient_evidence"]),
  votes: z.array(z.object({
    agentId: z.enum(AI_AGENT_IDS),
    vote: z.enum(["approve", "reject", "abstain"]),
    confidenceBps: z.number().int().min(0).max(10_000),
    rationale: z.string().trim().min(1).max(1200),
  }).strict()).min(2).max(8),
  dissentSummary: z.string().max(2000),
}).strict().superRefine((consensus, ctx) => {
  const ids = consensus.votes.map(vote => vote.agentId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["votes"], message: "Each agent may vote only once" });
  if (consensus.verdict === "approve") {
    const votesByAgent = new Map(consensus.votes.map(vote => [vote.agentId, vote]));
    const missingCoreAgents = MARKET_INTELLIGENCE_CORE_AGENT_IDS.filter(agentId => !votesByAgent.has(agentId));
    if (missingCoreAgents.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["votes"],
        message: `Approval quorum is missing core agents: ${missingCoreAgents.join(", ")}`,
      });
    }
    const coreApprovals = MARKET_INTELLIGENCE_CORE_AGENT_IDS.filter(agentId =>
      votesByAgent.get(agentId)?.vote === "approve",
    ).length;
    if (coreApprovals < 3 || votesByAgent.get("risk")?.vote !== "approve" ||
        votesByAgent.get("critic")?.vote !== "approve") {
      ctx.addIssue({
        code: "custom",
        path: ["verdict"],
        message: "Approval requires at least three of four core agents, including Risk and Critic",
      });
    }
  }
});

export const agentDecisionProposalCreateSchema = z.object({
  runId: z.string().uuid(),
  actionType: z.enum(decisionActionTypes),
  payload: z.record(z.string(), z.unknown()),
  rationale: z.string().trim().min(1).max(4000),
  consensus: agentDecisionConsensusSchema,
  idempotencyKey: z.string().regex(/^[A-Za-z0-9:_-]{16,64}$/),
  expiresInSeconds: z.number().int().min(60).max(86_400).default(900),
}).strict().superRefine((input, ctx) => {
  if (input.consensus.verdict !== "approve") ctx.addIssue({ code: "custom", path: ["consensus", "verdict"], message: "Only an agent-approved decision can be submitted for owner approval" });
  if (input.actionType === "risk_limit_change" && Object.keys(input.payload).length === 0) {
    ctx.addIssue({ code: "custom", path: ["payload"], message: "Risk change must include explicit proposed limits" });
  }
});

export const agentDecisionListSchema = z.object({
  status: z.enum(decisionStatuses).optional(),
  limit: z.number().int().min(1).max(100).default(30),
}).strict();

export const agentDecisionOwnerActionSchema = z.object({
  proposalId: z.string().uuid(),
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
  action: z.enum(["approve", "reject"]),
}).strict();

export type AgentDecisionProposalCreate = z.infer<typeof agentDecisionProposalCreateSchema>;
