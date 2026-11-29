import { and, eq, gt, isNull } from "drizzle-orm";
import { adminSessions } from "../drizzle/schema";
import { getDb } from "./db";

export type AdminSessionRecord = {
  id: string;
  email: string;
  expiresAt: number;
  createdAt: number;
};

export interface AdminSessionStore {
  create(session: AdminSessionRecord): Promise<void>;
  isActive(id: string, now: number): Promise<boolean>;
  revoke(id: string, now: number): Promise<void>;
}

function requireDatabase() {
  return getDb().then(db => {
    if (!db) throw new Error("Administrator session database is unavailable");
    return db;
  });
}

/**
 * Database-backed session state. All failures propagate so callers can fail
 * closed; an unavailable database must never silently accept a JWT.
 */
export const databaseAdminSessionStore: AdminSessionStore = {
  async create(session) {
    const db = await requireDatabase();
    await db.insert(adminSessions).values(session);
  },

  async isActive(id, now) {
    const db = await requireDatabase();
    const rows = await db.select({ id: adminSessions.id })
      .from(adminSessions)
      .where(and(
        eq(adminSessions.id, id),
        gt(adminSessions.expiresAt, now),
        isNull(adminSessions.revokedAt),
      ))
      .limit(1);
    return rows.length === 1;
  },

  async revoke(id, now) {
    const db = await requireDatabase();
    await db.update(adminSessions)
      .set({ revokedAt: now })
      .where(and(
        eq(adminSessions.id, id),
        isNull(adminSessions.revokedAt),
      ));
  },
};
