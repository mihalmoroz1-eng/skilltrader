import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, like, or, sql } from "drizzle-orm";
import { agentMemoryEntries, agentMissions } from "../../drizzle/schema";
import type { AiAgentId } from "@shared/agentRegistry";
import type { AgentMission } from "@shared/agentMissions";
import type { AgentMemoryCreateInput } from "@shared/agentMemory";
import { getDb } from "../db";

const DAY_MS = 86_400_000;

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DatabaseProvider = () => Promise<Database>;

async function requireDatabase(): Promise<Database> {
  const db = await getDb();
  if (!db) throw new Error("AI Brain storage is unavailable. Configure DATABASE_URL and apply migration 0011.");
  return db;
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/gu, character => `\\${character}`);
}

export class AgentBrainStore {
  constructor(
    private readonly databaseProvider: DatabaseProvider = requireDatabase,
    private readonly now: () => number = Date.now,
    private readonly createId: () => string = randomUUID,
  ) {}

  async recordCompletedRun(
    ownerOpenId: string,
    runId: string,
    missions: readonly AgentMission[],
  ): Promise<void> {
    if (!ownerOpenId || !runId || missions.length === 0) {
      throw new Error("Owner, run ID and at least one completed mission are required.");
    }
    const db = await this.databaseProvider();
    const rows = missions.map(mission => ({
      missionId: mission.missionId,
      runId,
      ownerOpenId,
      agentId: mission.agentId,
      status: mission.status,
      attemptCount: mission.attemptCount,
      attemptBudget: mission.attemptBudget,
      createdAt: mission.createdAt,
      updatedAt: mission.updatedAt,
      startedAt: mission.startedAt,
      finishedAt: mission.finishedAt,
      promptVersion: mission.promptVersion,
      sourceDigest: mission.sourceDigest,
      model: mission.model ?? null,
      resultDigest: mission.resultDigest ?? null,
      failureCode: mission.failureCode ?? null,
    }));
    await db.transaction(async tx => {
      for (const row of rows) {
        await tx.insert(agentMissions).values(row).onDuplicateKeyUpdate({
          set: { missionId: sql`${agentMissions.missionId}` },
        });
      }
    });
  }

  async listMissions(ownerOpenId: string, input: { agentId?: AiAgentId; limit: number }) {
    const db = await this.databaseProvider();
    const filters = [eq(agentMissions.ownerOpenId, ownerOpenId)];
    if (input.agentId) filters.push(eq(agentMissions.agentId, input.agentId));
    return db.select({
      missionId: agentMissions.missionId,
      runId: agentMissions.runId,
      agentId: agentMissions.agentId,
      status: agentMissions.status,
      attemptCount: agentMissions.attemptCount,
      attemptBudget: agentMissions.attemptBudget,
      createdAt: agentMissions.createdAt,
      startedAt: agentMissions.startedAt,
      finishedAt: agentMissions.finishedAt,
      promptVersion: agentMissions.promptVersion,
      sourceDigest: agentMissions.sourceDigest,
      model: agentMissions.model,
      resultDigest: agentMissions.resultDigest,
      failureCode: agentMissions.failureCode,
    }).from(agentMissions)
      .where(and(...filters))
      .orderBy(desc(agentMissions.createdAt))
      .limit(input.limit);
  }

  async createMemory(ownerOpenId: string, input: AgentMemoryCreateInput) {
    if (!ownerOpenId) throw new Error("Authenticated owner is required to save AI memory.");
    const db = await this.databaseProvider();
    const now = this.now();
    const expiresAt = input.expiresInDays === undefined
      ? null
      : now + input.expiresInDays * DAY_MS;
    const id = this.createId();
    const sourceDigest = digest(`owner-note:v1:${input.memoryType}:${input.content}`);
    await db.insert(agentMemoryEntries).values({
      id,
      ownerOpenId,
      agentId: input.agentId ?? null,
      memoryType: input.memoryType,
      content: input.content,
      sourceType: "owner_note",
      sourceDigest,
      confidenceBps: 10_000,
      ownerApproved: 1,
      createdAt: now,
      expiresAt,
      archivedAt: null,
    });
    return { id, sourceDigest, createdAt: now, expiresAt, ownerApproved: true };
  }

  async listMemory(
    ownerOpenId: string,
    input: { agentId?: AiAgentId; query?: string; limit: number },
  ) {
    const now = this.now();
    const filters = [
      eq(agentMemoryEntries.ownerOpenId, ownerOpenId),
      eq(agentMemoryEntries.ownerApproved, 1),
      isNull(agentMemoryEntries.archivedAt),
      or(isNull(agentMemoryEntries.expiresAt), gt(agentMemoryEntries.expiresAt, now))!,
    ];
    if (input.agentId) {
      filters.push(or(
        isNull(agentMemoryEntries.agentId),
        eq(agentMemoryEntries.agentId, input.agentId),
      )!);
    }
    if (input.query) {
      filters.push(like(agentMemoryEntries.content, `%${escapeLike(input.query)}%`));
    }
    const db = await this.databaseProvider();
    return db.select({
      id: agentMemoryEntries.id,
      agentId: agentMemoryEntries.agentId,
      memoryType: agentMemoryEntries.memoryType,
      content: agentMemoryEntries.content,
      sourceType: agentMemoryEntries.sourceType,
      sourceDigest: agentMemoryEntries.sourceDigest,
      confidenceBps: agentMemoryEntries.confidenceBps,
      createdAt: agentMemoryEntries.createdAt,
      expiresAt: agentMemoryEntries.expiresAt,
    }).from(agentMemoryEntries)
      .where(and(...filters))
      .orderBy(desc(agentMemoryEntries.createdAt))
      .limit(input.limit);
  }

  async retrieveContext(
    ownerOpenId: string,
    agentId: AiAgentId,
    query: string,
    limit = 8,
  ) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      throw new Error("AI memory retrieval limit must be between 1 and 20.");
    }
    const now = this.now();
    const filters = [
      eq(agentMemoryEntries.ownerOpenId, ownerOpenId),
      eq(agentMemoryEntries.ownerApproved, 1),
      isNull(agentMemoryEntries.archivedAt),
      or(isNull(agentMemoryEntries.expiresAt), gt(agentMemoryEntries.expiresAt, now))!,
      or(isNull(agentMemoryEntries.agentId), eq(agentMemoryEntries.agentId, agentId))!,
    ];
    const queryTerms = [...new Set(query.trim().split(/\\s+/u)
      .map(term => term.trim())
      .filter(term => term.length >= 2)
      .slice(0, 8))];
    if (queryTerms.length > 0) {
      filters.push(or(...queryTerms.map(term =>
        like(agentMemoryEntries.content, `%${escapeLike(term.slice(0, 48))}%`),
      ))!);
    }
    const db = await this.databaseProvider();
    return db.select({
      id: agentMemoryEntries.id,
      memoryType: agentMemoryEntries.memoryType,
      content: agentMemoryEntries.content,
      sourceDigest: agentMemoryEntries.sourceDigest,
      confidenceBps: agentMemoryEntries.confidenceBps,
      createdAt: agentMemoryEntries.createdAt,
      expiresAt: agentMemoryEntries.expiresAt,
    }).from(agentMemoryEntries)
      .where(and(...filters))
      .orderBy(desc(agentMemoryEntries.confidenceBps), desc(agentMemoryEntries.createdAt))
      .limit(limit);
  }

  async archiveMemory(ownerOpenId: string, memoryId: string): Promise<boolean> {
    const db = await this.databaseProvider();
    const result = await db.update(agentMemoryEntries)
      .set({ archivedAt: this.now() })
      .where(and(
        eq(agentMemoryEntries.id, memoryId),
        eq(agentMemoryEntries.ownerOpenId, ownerOpenId),
        isNull(agentMemoryEntries.archivedAt),
      ));
    return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
  }
}

export const agentBrainStore = new AgentBrainStore();
