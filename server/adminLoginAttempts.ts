import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { adminLoginAttempts } from "../drizzle/schema";
import { getDb } from "./db";
import { isAdminAuthDemoMode } from "./_core/adminAuthMode";

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_ATTEMPTS_PER_SOURCE = 12;
const MFA_MAX_ATTEMPTS_PER_CHALLENGE = 10;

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
 * Bucket keys are SHA-256 digests. Raw IP addresses and MFA challenge tokens
 * are never persisted in the rate-limit table.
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

export function createScopedAdminLoginAttemptLimiter(
  store: AdminLoginAttemptStore,
  scope: string,
  identifier: string,
  options: { windowMs?: number; maxAttempts: number; now?: () => number },
) {
  const normalizedIdentifier = identifier.trim();
  const windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
  const maxAttempts = options.maxAttempts;
  if (!/^[a-z0-9-]{1,32}$/u.test(scope) ||
      normalizedIdentifier.length < 1 || normalizedIdentifier.length > 512 ||
      !Number.isSafeInteger(windowMs) || windowMs < 1 ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error("Invalid administrator attempt limiter configuration");
  }

  const bucketKey = createHash("sha256")
    .update(`${scope}\0${normalizedIdentifier}`, "utf8")
    .digest("hex");
  const now = options.now ?? Date.now;

  return {
    consume(): Promise<boolean> {
      return store.consume(bucketKey, now(), windowMs, maxAttempts);
    },
    reset(): Promise<void> {
      return store.reset(bucketKey);
    },
  };
}

/**
 * Process-local fallback used only when `DATABASE_URL` is absent, so the demo
 * build can still rate-limit administrator logins. It is bounded and prunes
 * expired buckets, but it is not shared between instances: a deployment with a
 * database must never rely on it.
 */
export function createInMemoryAdminLoginAttemptStore(
  options: { maxBuckets?: number; cleanupIntervalMs?: number } = {},
): AdminLoginAttemptStore {
  const maxBuckets = options.maxBuckets ?? 10_000;
  const cleanupIntervalMs = options.cleanupIntervalMs ?? 60_000;
  const buckets = new Map<string, { attemptCount: number; windowStartedAt: number; expiresAt: number }>();
  let lastSweep = 0;

  const sweep = (now: number) => {
    if (now - lastSweep < cleanupIntervalMs && buckets.size <= maxBuckets) return;
    lastSweep = now;
    for (const [key, bucket] of buckets) {
      if (bucket.expiresAt <= now) buckets.delete(key);
    }
    while (buckets.size > maxBuckets) {
      const oldest = buckets.keys().next();
      if (oldest.done) break;
      buckets.delete(oldest.value);
    }
  };

  return {
    async consume(key, now, windowMs, maxAttempts) {
      sweep(now);
      const current = buckets.get(key);
      if (!current || current.expiresAt <= now) {
        buckets.set(key, { attemptCount: 1, windowStartedAt: now, expiresAt: now + windowMs });
        return maxAttempts >= 1;
      }
      current.attemptCount = Math.min(current.attemptCount + 1, maxAttempts + 1);
      return current.attemptCount <= maxAttempts;
    },
    async reset(key) {
      buckets.delete(key);
    },
  };
}

/** Shared demo-mode store; a database deployment uses the Drizzle store instead. */
export const inMemoryAdminLoginAttemptStore = createInMemoryAdminLoginAttemptStore();

/**
 * Resolved per call rather than at import time so a database-less
 * non-production run selects the demo store and tests can switch modes
 * without a restart. Production without `DATABASE_URL` keeps the database
 * store, which fails closed.
 */
function adminLoginAttemptStore(): AdminLoginAttemptStore {
  return isAdminAuthDemoMode() ? inMemoryAdminLoginAttemptStore : databaseAdminLoginAttemptStore;
}

/**
 * Each network source gets an independent budget. This avoids a single
 * account-wide bucket that an unauthenticated attacker could exhaust to lock
 * out the administrator. The transport peer address is supplied by Express;
 * forwarded headers are deliberately not trusted here.
 */
export function consumeAdminAccountLoginAttempt(sourceAddress: string): Promise<boolean> {
  return createScopedAdminLoginAttemptLimiter(
    adminLoginAttemptStore(),
    "admin-login-source",
    sourceAddress,
    { maxAttempts: LOGIN_MAX_ATTEMPTS_PER_SOURCE },
  ).consume();
}

export function resetAdminAccountLoginAttempts(sourceAddress: string): Promise<void> {
  return createScopedAdminLoginAttemptLimiter(
    adminLoginAttemptStore(),
    "admin-login-source",
    sourceAddress,
    { maxAttempts: LOGIN_MAX_ATTEMPTS_PER_SOURCE },
  ).reset();
}

/** MFA attempts are scoped to a single opaque challenge, not a global bucket. */
export function consumeAdminMfaVerificationAttempt(challengeToken: string): Promise<boolean> {
  return createScopedAdminLoginAttemptLimiter(
    adminLoginAttemptStore(),
    "admin-mfa-challenge",
    challengeToken,
    { maxAttempts: MFA_MAX_ATTEMPTS_PER_CHALLENGE },
  ).consume();
}

export function resetAdminMfaVerificationAttempts(challengeToken: string): Promise<void> {
  return createScopedAdminLoginAttemptLimiter(
    adminLoginAttemptStore(),
    "admin-mfa-challenge",
    challengeToken,
    { maxAttempts: MFA_MAX_ATTEMPTS_PER_CHALLENGE },
  ).reset();
}
