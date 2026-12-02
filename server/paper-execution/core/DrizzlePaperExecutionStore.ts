import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { paperAccounts, paperEvents, paperPositions, paperSignalReviews } from "../../../drizzle/schema";
import { getDb } from "../../db";
import type {
  PaperAccountConfig, PaperPosition, PaperSignalRecord, PaperSignalReviewScan, PaperSignalEventRecord,
  PaperSignalRevalidationAudit,
} from "./PaperExecutionEngine";

export class PaperStateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaperStateConflictError";
  }
}

export type PaperAccountRecord = PaperAccountConfig & {
  userOpenId: string;
  currency: string;
};

function parseScaled(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, "0"));
}
function formatScaled(value: bigint): string {
  const whole = value / 100_000_000n;
  const fraction = (value % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
function mapSignal(row: typeof paperSignalReviews.$inferSelect): PaperSignalRecord {
  let thesisCodes: string[];
  try {
    const parsed: unknown = JSON.parse(row.thesisCodes);
    if (!Array.isArray(parsed) || parsed.some(code => typeof code !== "string")) throw new Error("invalid");
    thesisCodes = parsed;
  } catch {
    throw new Error("Stored PAPER signal thesis codes are malformed");
  }
  return {
    userOpenId: row.userOpenId, signalId: row.signalId, marketRunId: row.marketRunId,
    validationDigest: row.validationDigest, marketEvidenceDigest: row.marketEvidenceDigest,
    symbol: row.symbol, interval: row.interval, marketDataSource: row.marketDataSource, direction: row.direction,
    thesisCodes, createdAt: row.createdAtMs, expiresAt: row.expiresAtMs, status: row.status,
  };
}

function mapPaperEvent(row: typeof paperEvents.$inferSelect): PaperSignalEventRecord | null {
  if (!row.eventType.startsWith("signal_")) return null;
  return {
    id: row.id,
    eventType: row.eventType as PaperSignalEventRecord["eventType"],
    entityId: row.entityId,
    eventPayload: row.eventPayload,
    occurredAt: row.occurredAt,
  };
}
function mapPosition(row: typeof paperPositions.$inferSelect): PaperPosition {
  return {
    id: row.id, userOpenId: row.userOpenId, signalId: row.signalId, marketRunId: row.marketRunId,
    symbol: row.symbol, interval: row.interval, marketDataSource: row.marketDataSource,
    executionPriceSource: row.executionPriceSource, instrumentRulesSource: row.instrumentRulesSource,
    side: row.side, quantity: row.quantity,
    notional: row.notional, entryPrice: row.entryPrice, stopPrice: row.stopPrice,
    targetPrice: row.targetPrice ?? "", contractMultiplier: row.contractMultiplier,
    tickSize: row.tickSize, entryFee: row.entryFee, status: row.status,
    openedAt: row.openedAt, closedAt: row.closedAt ?? undefined, exitPrice: row.exitPrice ?? undefined,
    grossPnl: row.grossPnl ?? undefined, netPnl: row.netPnl ?? undefined,
    feesPaid: row.feesPaid, exitReason: row.exitReason ?? undefined,
  };
}

export class DrizzlePaperExecutionStore {
  async createAccount(userOpenId: string, config: PaperAccountConfig, now: number): Promise<PaperAccountRecord> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    await db.transaction(async tx => {
      await tx.insert(paperAccounts).values({
        userOpenId, currency: "USDT", startingBalance: config.startingBalance,
        cashBalance: config.cashBalance, realizedDailyLoss: config.realizedDailyLoss,
        dailyLossDate: config.dailyLossDate, riskPerTradeBps: config.riskPerTradeBps,
        maxDailyLossBps: config.maxDailyLossBps, maxGrossExposureBps: config.maxGrossExposureBps,
        maxOpenPositions: config.maxOpenPositions, feeBps: config.feeBps, slippageBps: config.slippageBps,
      });
      await tx.insert(paperEvents).values({
        userOpenId, eventType: "account_initialized", entityId: null,
        eventPayload: JSON.stringify({ currency: "USDT", startingBalance: config.startingBalance }),
        occurredAt: now,
      });
    });
    return { userOpenId, currency: "USDT", ...config };
  }

  async getAccount(userOpenId: string): Promise<PaperAccountRecord | null> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperAccounts).where(eq(paperAccounts.userOpenId, userOpenId)).limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      userOpenId: row.userOpenId, currency: row.currency,
      startingBalance: row.startingBalance, cashBalance: row.cashBalance,
      realizedDailyLoss: row.realizedDailyLoss, dailyLossDate: row.dailyLossDate,
      riskPerTradeBps: row.riskPerTradeBps, maxDailyLossBps: row.maxDailyLossBps,
      maxGrossExposureBps: row.maxGrossExposureBps, maxOpenPositions: row.maxOpenPositions,
      feeBps: row.feeBps, slippageBps: row.slippageBps,
    };
  }

  async getSignal(userOpenId: string, signalId: string): Promise<PaperSignalRecord | null> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperSignalReviews).where(and(
      eq(paperSignalReviews.userOpenId, userOpenId), eq(paperSignalReviews.signalId, signalId),
    )).limit(1);
    return rows[0] ? mapSignal(rows[0]) : null;
  }

  async recordSignalReview(scan: PaperSignalReviewScan, now: number): Promise<boolean> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    if (!Number.isSafeInteger(now) || now < 0 ||
        !Number.isSafeInteger(scan.scannedAt) || scan.scannedAt < 0 || scan.scannedAt > now) {
      throw new PaperStateConflictError("Signal scan timestamps are invalid or in the future");
    }
    const candidate = scan.validationStatus === "reviewable" ? scan.candidate : null;
    if (candidate && (
      candidate.createdAt !== scan.scannedAt ||
      candidate.symbol !== scan.symbol ||
      candidate.interval !== scan.interval ||
      candidate.marketDataSource !== scan.marketDataSource ||
      candidate.marketRunId !== scan.marketRunId ||
      !Number.isSafeInteger(candidate.expiresAt) ||
      candidate.expiresAt <= candidate.createdAt ||
      candidate.expiresAt <= now
    )) {
      throw new PaperStateConflictError("Signal candidate expiry is invalid or has already elapsed");
    }

    return db.transaction(async tx => {
      // Idempotent delivery: an already stored, still-actionable review for
      // this exact candidate remains reviewable without recording a duplicate.
      if (candidate) {
        const duplicateRows = await tx.select().from(paperSignalReviews).where(and(
          eq(paperSignalReviews.userOpenId, scan.userOpenId),
          eq(paperSignalReviews.signalId, candidate.signalId),
        )).limit(1).for("update");
        const duplicate = duplicateRows[0];
        if (duplicate) {
          const identityMatches =
            duplicate.marketRunId === candidate.marketRunId &&
            duplicate.symbol === candidate.symbol &&
            duplicate.interval === candidate.interval &&
            duplicate.direction === candidate.direction &&
            duplicate.createdAtMs === candidate.createdAt &&
            duplicate.expiresAtMs === candidate.expiresAt;
          const actionable =
            duplicate.status === "pending" || duplicate.status === "accepted";
          return identityMatches && actionable && now < duplicate.expiresAtMs;
        }
      }

      // Lock the newest lifecycle row for this owner/symbol/interval before
      // applying a scan. A late response from an older analysis must not revive
      // a signal after a newer scan has already been persisted.
      const latestRows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, scan.userOpenId),
        eq(paperSignalReviews.symbol, scan.symbol),
        eq(paperSignalReviews.interval, scan.interval),
      )).orderBy(desc(paperSignalReviews.createdAtMs)).limit(1).for("update");
      const latest = latestRows[0];
      if (latest) {
        const latestCreatedAt = latest.createdAtMs;
        if (!Number.isSafeInteger(latestCreatedAt) ||
            latestCreatedAt >= scan.scannedAt ||
            latest.marketRunId === scan.marketRunId) {
          return false;
        }
      }

      const activeRows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, scan.userOpenId),
        inArray(paperSignalReviews.status, ["pending", "accepted"]),
      )).for("update");

      for (const row of activeRows) {
        const createdAt = row.createdAtMs;
        const expiresAt = row.expiresAtMs;
        const invalidClock = !Number.isSafeInteger(createdAt) || createdAt < 0 ||
          !Number.isSafeInteger(expiresAt) || expiresAt <= createdAt;
        const clockPrecedesCreation = !invalidClock && now < createdAt;
        const expired = invalidClock || (!clockPrecedesCreation && now >= expiresAt);
        const superseded = !invalidClock && !clockPrecedesCreation && !expired &&
          row.symbol === scan.symbol &&
          row.interval === scan.interval &&
          createdAt < scan.scannedAt;
        if (!expired && !superseded) continue;

        const nextStatus = expired ? "expired" as const : "superseded" as const;
        await tx.update(paperSignalReviews).set({ status: nextStatus }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, scan.userOpenId)));
        await tx.insert(paperEvents).values({
          userOpenId: scan.userOpenId,
          eventType: expired ? "signal_expired" : "signal_superseded",
          entityId: row.signalId,
          eventPayload: JSON.stringify({
            previousStatus: row.status,
            expiresAt,
            reason: expired ? "review_ttl_elapsed" : "newer_market_validation",
            supersededByMarketRunId: superseded ? scan.marketRunId : undefined,
            supersededBySignalId: superseded ? candidate?.signalId ?? null : undefined,
          }),
          occurredAt: now,
        });
      }

      if (!candidate) return false;

      await tx.insert(paperSignalReviews).values({
        userOpenId: scan.userOpenId,
        signalId: candidate.signalId,
        marketRunId: scan.marketRunId,
        validationDigest: scan.validationDigest,
        marketEvidenceDigest: scan.marketEvidenceDigest,
        symbol: scan.symbol,
        interval: scan.interval,
        marketDataSource: scan.marketDataSource,
        direction: candidate.direction,
        thesisCodes: JSON.stringify(candidate.thesisCodes),
        status: "pending",
        createdAt: new Date(candidate.createdAt),
        createdAtMs: candidate.createdAt,
        expiresAtMs: candidate.expiresAt,
      });
      await tx.insert(paperEvents).values({
        userOpenId: scan.userOpenId,
        eventType: "signal_recorded",
        entityId: candidate.signalId,
        eventPayload: JSON.stringify({
          marketRunId: scan.marketRunId,
          validationDigest: scan.validationDigest,
          marketEvidenceDigest: scan.marketEvidenceDigest,
          direction: candidate.direction,
          expiresAt: candidate.expiresAt,
        }),
        occurredAt: now,
      });
      return true;
    });
  }

  async setSignalStatus(userOpenId: string, signalId: string, status: "accepted" | "dismissed", now: number, audit?: PaperSignalRevalidationAudit): Promise<PaperSignalRecord> {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new PaperStateConflictError("Signal review timestamp is invalid");
    }
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const result = await db.transaction(async tx => {
      const rows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, userOpenId), eq(paperSignalReviews.signalId, signalId),
      )).limit(1).for("update");
      const row = rows[0];
      if (!row || row.status !== "pending") throw new PaperStateConflictError("Signal is missing or no longer pending");

      const createdAt = row.createdAtMs;
      const expiresAt = row.expiresAtMs;
      if (!Number.isSafeInteger(createdAt) || createdAt < 0 ||
          !Number.isSafeInteger(expiresAt) || expiresAt <= createdAt) {
        await tx.update(paperSignalReviews).set({ status: "expired" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
        await tx.insert(paperEvents).values({
          userOpenId, eventType: "signal_expired", entityId: signalId,
          eventPayload: JSON.stringify({ previousStatus: row.status, expiresAt, reason: "invalid_stored_expiry" }),
          occurredAt: now,
        });
        return { expired: true as const };
      }
      if (now < createdAt) {
        throw new PaperStateConflictError("Server clock precedes signal creation time");
      }
      if (now >= expiresAt) {
        await tx.update(paperSignalReviews).set({ status: "expired" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
        await tx.insert(paperEvents).values({
          userOpenId, eventType: "signal_expired", entityId: signalId,
          eventPayload: JSON.stringify({ previousStatus: row.status, expiresAt, reason: "review_ttl_elapsed" }),
          occurredAt: now,
        });
        return { expired: true as const };
      }

      await tx.update(paperSignalReviews).set({ status }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
      await tx.insert(paperEvents).values({
        userOpenId, eventType: status === "accepted" ? "signal_accepted" : "signal_dismissed",
        entityId: signalId,
        eventPayload: JSON.stringify({ status, expiresAt, ...(audit ? { revalidation: audit } : {}) }),
        occurredAt: now,
      });
      return { expired: false as const, signal: mapSignal({ ...row, status }) };
    });
    if (result.expired) throw new PaperStateConflictError("Signal review has expired");
    return result.signal;
  }

  async supersedeSignal(
    userOpenId: string,
    signalId: string,
    now: number,
    audit: PaperSignalRevalidationAudit,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(now) || now < 0 ||
        !Number.isSafeInteger(audit.checkedAt) || audit.checkedAt < 0 ||
        audit.checkedAt > now || !/^[a-f0-9]{64}$/.test(audit.digest)) {
      throw new PaperStateConflictError("Signal revalidation audit metadata is invalid");
    }
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    return db.transaction(async tx => {
      const rows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, userOpenId),
        eq(paperSignalReviews.signalId, signalId),
      )).limit(1).for("update");
      const row = rows[0];
      if (!row || (row.status !== "pending" && row.status !== "accepted")) return false;

      const createdAt = row.createdAtMs;
      const expiresAt = row.expiresAtMs;
      if (!Number.isSafeInteger(createdAt) || createdAt < 0 ||
          !Number.isSafeInteger(expiresAt) || expiresAt <= createdAt ||
          now < createdAt || now >= expiresAt) {
        await tx.update(paperSignalReviews).set({ status: "expired" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
        await tx.insert(paperEvents).values({
          userOpenId,
          eventType: "signal_expired",
          entityId: signalId,
          eventPayload: JSON.stringify({
            previousStatus: row.status,
            expiresAt,
            reason: "signal_expired_before_revalidation_commit",
            revalidation: audit,
          }),
          occurredAt: now,
        });
        return false;
      }

      await tx.update(paperSignalReviews).set({ status: "superseded" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
      await tx.insert(paperEvents).values({
        userOpenId,
        eventType: "signal_superseded",
        entityId: signalId,
        eventPayload: JSON.stringify({
          previousStatus: row.status,
          reason: "fresh_market_revalidation_failed",
          revalidation: audit,
        }),
        occurredAt: now,
      });
      return true;
    });
  }

  async expireSignal(userOpenId: string, signalId: string, now: number): Promise<void> {
    if (!Number.isSafeInteger(now) || now < 0) {
      throw new PaperStateConflictError("Signal expiry timestamp is invalid");
    }
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    await db.transaction(async tx => {
      const rows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, userOpenId),
        eq(paperSignalReviews.signalId, signalId),
      )).limit(1).for("update");
      const row = rows[0];
      if (!row || (row.status !== "pending" && row.status !== "accepted")) return;
      const createdAt = row.createdAtMs;
      const expiresAt = row.expiresAtMs;
      if (Number.isSafeInteger(createdAt) && createdAt >= 0 &&
          Number.isSafeInteger(expiresAt) && expiresAt > createdAt &&
          (now < createdAt || now < expiresAt)) return;
      await tx.update(paperSignalReviews).set({ status: "expired" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
      await tx.insert(paperEvents).values({
        userOpenId, eventType: "signal_expired", entityId: signalId,
        eventPayload: JSON.stringify({
          previousStatus: row.status,
          expiresAt,
          reason: Number.isSafeInteger(createdAt) && Number.isSafeInteger(expiresAt) && expiresAt > createdAt
            ? "review_ttl_elapsed"
            : "invalid_stored_expiry",
        }),
        occurredAt: now,
      });
    });
  }

  async getOpenPositions(userOpenId: string): Promise<PaperPosition[]> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperPositions).where(and(
      eq(paperPositions.userOpenId, userOpenId), eq(paperPositions.status, "open"),
    )).orderBy(asc(paperPositions.openedAt));
    return rows.map(mapPosition);
  }

  async getPosition(userOpenId: string, positionId: number): Promise<PaperPosition | null> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperPositions).where(and(
      eq(paperPositions.userOpenId, userOpenId), eq(paperPositions.id, positionId),
    )).limit(1);
    return rows[0] ? mapPosition(rows[0]) : null;
  }

  async listPositions(userOpenId: string, limit = 100): Promise<PaperPosition[]> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperPositions).where(eq(paperPositions.userOpenId, userOpenId))
      .orderBy(asc(paperPositions.openedAt)).limit(limit);
    return rows.map(mapPosition);
  }

  async openPositionAtomic(input: {
    userOpenId: string; signalId: string; position: PaperPosition;
    expectedCashBalance: string; expectedDailyLoss: string; expectedDailyLossDate: string;
    expectedOpenNotional: string; expectedOpenPositions: number;
    newCashBalance: string; newDailyLoss: string; dailyLossDate: string;
    expectedSignalCreatedAt: number; expectedSignalExpiresAt: number;
    revalidationAudit: PaperSignalRevalidationAudit; now: number;
  }): Promise<PaperPosition> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    if (!Number.isSafeInteger(input.now) || input.now < 0) {
      throw new PaperStateConflictError("PAPER position timestamp is invalid");
    }
    try {
      return await db.transaction(async tx => {
      const accountRows = await tx.select().from(paperAccounts).where(eq(paperAccounts.userOpenId, input.userOpenId)).limit(1).for("update");
      const account = accountRows[0];
      const signalRows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, input.userOpenId), eq(paperSignalReviews.signalId, input.signalId),
      )).limit(1).for("update");
      const signal = signalRows[0];
      const openRows = await tx.select().from(paperPositions).where(and(
        eq(paperPositions.userOpenId, input.userOpenId), eq(paperPositions.status, "open"),
      )).for("update");
      const openNotional = formatScaled(openRows.reduce((sum, row) => sum + parseScaled(row.notional), 0n));
      if (!account || !signal || signal.status !== "accepted") {
        throw new PaperStateConflictError("PAPER account or accepted signal changed before position open");
      }
      const signalCreatedAt = signal.createdAtMs;
      const signalExpiresAt = signal.expiresAtMs;
      if (signalCreatedAt !== input.expectedSignalCreatedAt ||
          signalExpiresAt !== input.expectedSignalExpiresAt ||
          input.now < signalCreatedAt) {
        throw new PaperStateConflictError("Signal approval changed before position open");
      }
      if (!Number.isSafeInteger(signalExpiresAt) || input.now >= signalExpiresAt) {
        throw new PaperStateConflictError("Signal approval expired before position open");
      }
      if (account.cashBalance !== input.expectedCashBalance ||
          account.realizedDailyLoss !== input.expectedDailyLoss ||
          account.dailyLossDate !== input.expectedDailyLossDate ||
          openRows.length !== input.expectedOpenPositions || openNotional !== input.expectedOpenNotional) {
        throw new PaperStateConflictError("PAPER account changed during risk evaluation; recalculate before opening");
      }
      await tx.update(paperAccounts).set({
        cashBalance: input.newCashBalance, realizedDailyLoss: input.newDailyLoss, dailyLossDate: input.dailyLossDate,
      }).where(eq(paperAccounts.userOpenId, input.userOpenId));
      await tx.update(paperSignalReviews).set({ status: "consumed" }).where(and(
        eq(paperSignalReviews.id, signal.id), eq(paperSignalReviews.userOpenId, input.userOpenId),
      ));
      await tx.insert(paperEvents).values({
        userOpenId: input.userOpenId,
        eventType: "signal_consumed",
        entityId: input.signalId,
        eventPayload: JSON.stringify({ positionSignalId: input.signalId, consumedAt: input.now, revalidation: input.revalidationAudit }),
        occurredAt: input.now,
      });
      await tx.insert(paperPositions).values({
        userOpenId: input.userOpenId, signalId: input.position.signalId,
        marketRunId: input.position.marketRunId, symbol: input.position.symbol,
        marketDataSource: input.position.marketDataSource,
        executionPriceSource: input.position.executionPriceSource,
        instrumentRulesSource: input.position.instrumentRulesSource,
        interval: input.position.interval, side: input.position.side,
        quantity: input.position.quantity, notional: input.position.notional,
        entryPrice: input.position.entryPrice, stopPrice: input.position.stopPrice,
        targetPrice: input.position.targetPrice, contractMultiplier: input.position.contractMultiplier,
        tickSize: input.position.tickSize, entryFee: input.position.entryFee,
        status: "open", openedAt: input.position.openedAt, feesPaid: input.position.feesPaid,
      });
      await tx.insert(paperEvents).values({
        userOpenId: input.userOpenId, eventType: "position_opened", entityId: input.signalId,
        eventPayload: JSON.stringify({
          symbol: input.position.symbol, side: input.position.side, quantity: input.position.quantity,
          marketDataSource: input.position.marketDataSource,
          executionPriceSource: input.position.executionPriceSource,
          instrumentRulesSource: input.position.instrumentRulesSource,
        }),
        occurredAt: input.now,
      });
      const rows = await tx.select().from(paperPositions).where(and(
        eq(paperPositions.userOpenId, input.userOpenId), eq(paperPositions.signalId, input.signalId),
      )).limit(1);
      if (!rows[0]) throw new Error("PAPER position insert did not return a record");
      return mapPosition(rows[0]);
      });
    } catch (error) {
      if (error instanceof PaperStateConflictError && /expired/i.test(error.message)) {
        await this.expireSignal(input.userOpenId, input.signalId, input.now);
      }
      throw error;
    }
  }

  async closePositionAtomic(input: {
    userOpenId: string; positionId: number; closedPosition: PaperPosition;
    expectedCashBalance: string; expectedDailyLoss: string; expectedDailyLossDate: string;
    newCashBalance: string; newDailyLoss: string; dailyLossDate: string; now: number;
  }): Promise<PaperPosition> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    return db.transaction(async tx => {
      const accountRows = await tx.select().from(paperAccounts).where(eq(paperAccounts.userOpenId, input.userOpenId)).limit(1).for("update");
      const account = accountRows[0];
      const positionRows = await tx.select().from(paperPositions).where(and(
        eq(paperPositions.userOpenId, input.userOpenId), eq(paperPositions.id, input.positionId),
      )).limit(1).for("update");
      const position = positionRows[0];
      if (!account || !position || position.status !== "open") {
        throw new PaperStateConflictError("PAPER account or open position changed before close");
      }
      if (account.cashBalance !== input.expectedCashBalance ||
          account.realizedDailyLoss !== input.expectedDailyLoss ||
          account.dailyLossDate !== input.expectedDailyLossDate) {
        throw new PaperStateConflictError("PAPER account changed during close calculation; retry with a fresh snapshot");
      }
      await tx.update(paperAccounts).set({
        cashBalance: input.newCashBalance, realizedDailyLoss: input.newDailyLoss, dailyLossDate: input.dailyLossDate,
      }).where(eq(paperAccounts.userOpenId, input.userOpenId));
      await tx.update(paperPositions).set({
        status: "closed", closedAt: input.closedPosition.closedAt!,
        exitPrice: input.closedPosition.exitPrice!, grossPnl: input.closedPosition.grossPnl!,
        netPnl: input.closedPosition.netPnl!, feesPaid: input.closedPosition.feesPaid,
        exitReason: input.closedPosition.exitReason!,
      }).where(and(
        eq(paperPositions.id, input.positionId), eq(paperPositions.userOpenId, input.userOpenId),
      ));
      await tx.insert(paperEvents).values({
        userOpenId: input.userOpenId, eventType: "position_closed", entityId: String(input.positionId),
        eventPayload: JSON.stringify({ exitPrice: input.closedPosition.exitPrice, netPnl: input.closedPosition.netPnl, reason: input.closedPosition.exitReason }),
        occurredAt: input.now,
      });
      const rows = await tx.select().from(paperPositions).where(and(
        eq(paperPositions.id, input.positionId), eq(paperPositions.userOpenId, input.userOpenId),
      )).limit(1);
      if (!rows[0]) throw new Error("Closed PAPER position could not be reloaded");
      return mapPosition(rows[0]);
    });
  }


  async listSignals(userOpenId: string, limit = 50): Promise<PaperSignalRecord[]> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const now = Date.now();
    await db.transaction(async tx => {
      const activeRows = await tx.select().from(paperSignalReviews).where(and(
        eq(paperSignalReviews.userOpenId, userOpenId),
        inArray(paperSignalReviews.status, ["pending", "accepted"]),
      )).for("update");
      for (const row of activeRows) {
        const createdAt = row.createdAtMs;
        const expiresAt = row.expiresAtMs;
        const validExpiry = Number.isSafeInteger(createdAt) && createdAt >= 0 &&
          Number.isSafeInteger(expiresAt) && expiresAt > createdAt;
        if (validExpiry && (now < createdAt || now < expiresAt)) continue;
        await tx.update(paperSignalReviews).set({ status: "expired" }).where(and(eq(paperSignalReviews.id, row.id), eq(paperSignalReviews.userOpenId, userOpenId)));
        await tx.insert(paperEvents).values({
          userOpenId, eventType: "signal_expired", entityId: row.signalId,
          eventPayload: JSON.stringify({ previousStatus: row.status, expiresAt, reason: "review_ttl_elapsed" }),
          occurredAt: now,
        });
      }
    });
    const rows = await db.select().from(paperSignalReviews).where(eq(paperSignalReviews.userOpenId, userOpenId))
      .orderBy(desc(paperSignalReviews.createdAtMs)).limit(limit);
    return rows.map(mapSignal);
  }

  async listSignalEvents(userOpenId: string, limit = 100): Promise<PaperSignalEventRecord[]> {
    const db = await getDb();
    if (!db) throw new Error("PAPER database is unavailable");
    const rows = await db.select().from(paperEvents).where(eq(paperEvents.userOpenId, userOpenId))
      .orderBy(desc(paperEvents.occurredAt)).limit(limit);
    return rows.map(mapPaperEvent).filter((event): event is PaperSignalEventRecord => event !== null);
  }

  async getPortfolio(userOpenId: string) {
    const [account, positions, signals] = await Promise.all([
      this.getAccount(userOpenId),
      this.listPositions(userOpenId),
      this.listSignals(userOpenId),
    ]);
    // listSignals performs the expiry sweep; read events afterwards so the
    // expiration entries created by this request appear in the same response.
    const events = await this.listSignalEvents(userOpenId);
    return { account, positions, signals, events };
  }
}
