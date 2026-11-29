import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { agentDecisionAudit, agentDecisionProposals } from "../../drizzle/schema";
import type { AgentDecisionProposalCreate } from "@shared/agentDecisions";
import { getDb } from "../db";

const MAX_PAYLOAD_BYTES = 64 * 1024;
type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DatabaseProvider = () => Promise<Database>;

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
function affectedRows(result: unknown): number {
  if (Array.isArray(result)) return Number((result[0] as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
  return Number((result as { affectedRows?: number } | undefined)?.affectedRows ?? 0);
}

export class AgentDecisionStore {
  constructor(
    private readonly databaseProvider: DatabaseProvider = async () => {
      const db = await getDb();
      if (!db) throw new Error("Decision approval storage is unavailable; configure DATABASE_URL and apply migration 0012.");
      return db;
    },
    private readonly now: () => number = Date.now,
    private readonly createId: () => string = randomUUID,
  ) {}

  async create(ownerOpenId: string, input: AgentDecisionProposalCreate) {
    if (!ownerOpenId) throw new Error("Authenticated owner is required.");
    const payloadJson = JSON.stringify(input.payload);
    if (Buffer.byteLength(payloadJson, "utf8") > MAX_PAYLOAD_BYTES) throw new Error("Decision payload exceeds 64 KiB.");
    const db = await this.databaseProvider();
    const now = this.now();
    const id = this.createId();
    const immutable = {
      id, ownerOpenId, runId: input.runId, actionType: input.actionType,
      payload: input.payload, rationale: input.rationale, consensus: input.consensus,
      expiresAt: now + input.expiresInSeconds * 1000,
    };
    const decisionDigest = digest(immutable);
    try {
      await db.transaction(async tx => {
        await tx.insert(agentDecisionProposals).values({
          id, ownerOpenId, runId: input.runId, actionType: input.actionType,
          payloadJson, decisionDigest, rationale: input.rationale,
          consensusJson: JSON.stringify(input.consensus), status: "pending",
          idempotencyKey: input.idempotencyKey,
          expiresAt: immutable.expiresAt, approvedAt: null, executedAt: null, createdAt: now,
        });
        await tx.insert(agentDecisionAudit).values({
          id: this.createId(), proposalId: id, ownerOpenId,
          eventType: "proposed", decisionDigest,
          detailJson: JSON.stringify({ actionType: input.actionType, agentVotes: input.consensus.votes.length }),
          occurredAt: now,
        });
      });
    } catch (error) {
      // A duplicate owner/idempotency pair is not a new decision; fetch the original.
      const existing = await db.select().from(agentDecisionProposals).where(and(
        eq(agentDecisionProposals.ownerOpenId, ownerOpenId),
        eq(agentDecisionProposals.idempotencyKey, input.idempotencyKey),
      )).limit(1);
      if (existing[0]) {
        if (existing[0].decisionDigest !== decisionDigest) {
          throw new Error("Idempotency key was already used for a different immutable decision.");
        }
        return this.toPublic(existing[0]);
      }
      throw error;
    }
    const created = await db.select().from(agentDecisionProposals).where(eq(agentDecisionProposals.id, id)).limit(1);
    if (!created[0]) throw new Error("Decision proposal was not persisted.");
    return this.toPublic(created[0]);
  }

  async list(ownerOpenId: string, input: { status?: typeof agentDecisionProposals.$inferSelect.status; limit: number }) {
    const db = await this.databaseProvider();
    const filters = [eq(agentDecisionProposals.ownerOpenId, ownerOpenId)];
    if (input.status) filters.push(eq(agentDecisionProposals.status, input.status));
    const rows = await db.select().from(agentDecisionProposals).where(and(...filters))
      .orderBy(desc(agentDecisionProposals.createdAt)).limit(input.limit);
    return rows.map(row => this.toPublic(row));
  }

  async decide(ownerOpenId: string, proposalId: string, expectedDigest: string, action: "approve" | "reject") {
    const db = await this.databaseProvider();
    const now = this.now();
    return db.transaction(async tx => {
      const rows = await tx.select().from(agentDecisionProposals).where(and(
        eq(agentDecisionProposals.id, proposalId),
        eq(agentDecisionProposals.ownerOpenId, ownerOpenId),
        eq(agentDecisionProposals.decisionDigest, expectedDigest),
        eq(agentDecisionProposals.status, "pending"),
        gt(agentDecisionProposals.expiresAt, now),
      )).limit(1);
      const proposal = rows[0];
      if (!proposal) return { success: false as const, reason: "not_pending_or_expired" as const };
      const nextStatus = action === "approve" ? "approved" : "rejected";
      const update = await tx.update(agentDecisionProposals).set({
        status: nextStatus,
        ...(action === "approve" ? { approvedAt: now } : {}),
      }).where(and(
        eq(agentDecisionProposals.id, proposalId),
        eq(agentDecisionProposals.ownerOpenId, ownerOpenId),
        eq(agentDecisionProposals.decisionDigest, expectedDigest),
        eq(agentDecisionProposals.status, "pending"),
        gt(agentDecisionProposals.expiresAt, now),
      ));
      if (affectedRows(update) !== 1) return { success: false as const, reason: "already_decided" as const };
      await tx.insert(agentDecisionAudit).values({
        id: this.createId(), proposalId, ownerOpenId,
        eventType: action === "approve" ? "approved" : "rejected",
        decisionDigest: expectedDigest, detailJson: JSON.stringify({ ownerAction: action }), occurredAt: now,
      });
      return { success: true as const, status: nextStatus, decisionDigest: expectedDigest };
    });
  }

  /** Atomically claims an approved, unexpired decision once. This does not execute a trade. */
  async claimForPaperExecution(ownerOpenId: string, proposalId: string, expectedDigest: string) {
    const db = await this.databaseProvider();
    const now = this.now();
    return db.transaction(async tx => {
      const update = await tx.update(agentDecisionProposals).set({ status: "executing" }).where(and(
        eq(agentDecisionProposals.id, proposalId),
        eq(agentDecisionProposals.ownerOpenId, ownerOpenId),
        eq(agentDecisionProposals.decisionDigest, expectedDigest),
        eq(agentDecisionProposals.status, "approved"),
        gt(agentDecisionProposals.expiresAt, now),
      ));
      if (affectedRows(update) !== 1) return { claimed: false as const };
      await tx.insert(agentDecisionAudit).values({
        id: this.createId(), proposalId, ownerOpenId, eventType: "execution_claimed",
        decisionDigest: expectedDigest, detailJson: JSON.stringify({ mode: "PAPER", liveExecution: false }), occurredAt: now,
      });
      return { claimed: true as const };
    });
  }

  private toPublic(row: typeof agentDecisionProposals.$inferSelect) {
    return {
      id: row.id, runId: row.runId, actionType: row.actionType,
      payload: JSON.parse(row.payloadJson) as Record<string, unknown>,
      rationale: row.rationale,
      consensus: JSON.parse(row.consensusJson) as Record<string, unknown>,
      decisionDigest: row.decisionDigest, status: row.status,
      expiresAt: row.expiresAt, approvedAt: row.approvedAt, createdAt: row.createdAt,
    };
  }
}

export const agentDecisionStore = new AgentDecisionStore();
