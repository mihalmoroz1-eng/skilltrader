import { eq, sql } from "drizzle-orm";
import { adminLoginAttempts } from "../drizzle/schema";
import { getDb } from "./db";

const ACCOUNT_BUCKET = "administrator-account";
const MFA_BUCKET = "administrator-mfa";
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_ATTEMPTS = 60;
const MFA_MAX_ATTEMPTS = 10;

export interface AdminLoginAttemptStore {
  consume(key: string, now: number, windowMs: number, maxAttempts: number): Promise<boolean>;
  reset(key: string): Promise<void>;
}

function requireDatabase() {
  return getDb().then(db => {
    if (!db) throw new Error("Administrator login limiter database is unavailable");
    return db;
  });
}

/**
 * A single fixed account bucket keeps the shared limiter bounded to one row.
 * The upsert increments atomically in MySQL, so concurrent requests and
 * multiple application instances share the same 15-minute budget.
 */
export const databaseAdminLoginAttemptStore: AdminLoginAttemptStore = {
  async consume(key, now, windowMs, maxAttempts) {
    const db = await requireDatabase();
    await db.insert(adminLoginAttempts).values({
      bucketKey: key,
      attemptCount: 1,
      windowStartedAt: now,
      expiresAt: now + windowMs,
    }).onDuplicateKeyUpdate({
      set: {
        attemptCount: sql`IF(${adminLoginAttempts.expiresAt} <= ${now}, 1, LEAST(${adminLoginAttempts.attemptCount} + 1, ${maxAttempts + 1}))`,
        windowStartedAt: sql`IF(${adminLoginAttempts.expiresAt} <= ${now}, ${now}, ${adminLoginAttempts.windowStartedAt})`,
        expiresAt: sql`IF(${adminLoginAttempts.expiresAt} <= ${now}, ${now + windowMs}, ${adminLoginAttempts.expiresAt})`,
      },
    });

    const rows = await db.select({ attemptCount: adminLoginAttempts.attemptCount })
      .from(adminLoginAttempts)
      .where(eq(adminLoginAttempts.bucketKey, key))
      .limit(1);
    return rows.length === 1 && rows[0].attemptCount <= maxAttempts;
  },

  async reset(key) {
    const db = await requireDatabase();
    await db.delete(adminLoginAttempts).where(eq(adminLoginAttempts.bucketKey, key));
  },
};

export function createAdminAccountLoginLimiter(
  store: AdminLoginAttemptStore,
  options: { bucketKey?: string; windowMs?: number; maxAttempts?: number; now?: () => number } = {},
) {
  const bucketKey = options.bucketKey ?? ACCOUNT_BUCKET;
  const windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
  const maxAttempts = options.maxAttempts ?? LOGIN_MAX_ATTEMPTS;
  const now = options.now ?? Date.now;

  if (!/^[a-z0-9-]{1,64}$/u.test(bucketKey) ||
      !Number.isSafeInteger(windowMs) || windowMs < 1 ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error("Invalid administrator attempt limiter configuration");
  }

  return {
    consume(): Promise<boolean> {
      return store.consume(bucketKey, now(), windowMs, maxAttempts);
    },
    reset(): Promise<void> {
      return store.reset(bucketKey);
    },
  };
}

const adminAccountLoginLimiter = createAdminAccountLoginLimiter(databaseAdminLoginAttemptStore);
const adminMfaVerificationLimiter = createAdminAccountLoginLimiter(databaseAdminLoginAttemptStore, {
  bucketKey: MFA_BUCKET,
  maxAttempts: MFA_MAX_ATTEMPTS,
});

/** Shared across all app instances through the configured MySQL database. */
export function consumeAdminAccountLoginAttempt(): Promise<boolean> {
  return adminAccountLoginLimiter.consume();
}

export function resetAdminAccountLoginAttempts(): Promise<void> {
  return adminAccountLoginLimiter.reset();
}


/** Separate shared budget for second-factor verification and recovery operations. */
export function consumeAdminMfaVerificationAttempt(): Promise<boolean> {
  return adminMfaVerificationLimiter.consume();
}

export function resetAdminMfaVerificationAttempts(): Promise<void> {
  return adminMfaVerificationLimiter.reset();
}
