import { and, eq, gt, isNull } from "drizzle-orm";
import { adminMfa, adminSessions } from "../drizzle/schema";
import { getDb } from "./db";
import { isAdminAuthDemoMode } from "./_core/adminAuthMode";

export type AdminSessionRecord = {
  id: string;
  email: string;
  expiresAt: number;
  createdAt: number;
  /** True only after the login challenge has consumed a valid second factor. */
  mfaVerified: boolean;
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
export const databaseAdminSessionStore: AdminSessionStore = {  async create(session) {
    const db = await requireDatabase();
    const { mfaVerified, ...persistedSession } = session;

    // Serialize session issuance with MFA activation. REPEATABLE READ also
    // protects the not-yet-created owner row through an InnoDB gap lock.
    await db.transaction(async tx => {
      const [mfaState] = await tx.select({ enabled: adminMfa.enabled })
        .from(adminMfa)
        .where(eq(adminMfa.id, "owner"))
        .for("update");

      if (mfaState?.enabled === 1 && !mfaVerified) {
        throw new Error("Administrator MFA verification is required before session creation");
      }

      await tx.insert(adminSessions).values(persistedSession);
    }, { isolationLevel: "repeatable read" });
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

/**
 * Process-local session store for the demo build, where `DATABASE_URL` is not
 * configured. Sessions live only in this process: a restart, or a second
 * instance, loses them. Production deployments must keep using the database.
 */
export function createInMemoryAdminSessionStore(): AdminSessionStore {
  const sessions = new Map<string, AdminSessionRecord>();
  return {
    async create(session) {
      sessions.set(session.id, { ...session });
    },
    async isActive(id, now) {
      const session = sessions.get(id);
      return session !== undefined && session.expiresAt > now;
    },
    async revoke(id) {
      sessions.delete(id);
    },
  };
}

const inMemoryAdminSessionStore = createInMemoryAdminSessionStore();

/**
 * Resolved per call so the demo store is chosen only for database-less
 * non-production runs, including in tests that stub the environment.
 * Production without `DATABASE_URL` keeps the database store and fails closed.
 */
export function adminSessionStoreForEnvironment(): AdminSessionStore {
  return isAdminAuthDemoMode() ? inMemoryAdminSessionStore : databaseAdminSessionStore;
}
