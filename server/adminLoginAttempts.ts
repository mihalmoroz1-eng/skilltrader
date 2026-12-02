import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { adminLoginAttempts } from "../drizzle/schema";
import { getDb } from "./db";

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
 * Each network source gets an independent budget. This avoids a single
 * account-wide bucket that an unauthenticated attacker could exhaust to lock
 * out the administrator. The transport peer address is supplied by Express;
 * forwarded headers are deliberately not trusted here.
 */
export function consumeAdminAccountLoginAttempt(sourceAddress: string): Promise<boolean> {
  return createScopedAdminLoginAttemptLimiter(
    databaseAdminLoginAttemptStore,
    "admin-login-source",
    sourceAddress,
    { maxAttempts: LOGIN_MAX_ATTEMPTS_PER_SOURCE },
  ).consume();
}

export function resetAdminAccountLoginAttempts(sourceAddress: string): Promise<void> {
  return createScopedAdminLoginAttemptLimiter(
    databaseAdminLoginAttemptStore,
    "admin-login-source",
    sourceAddress,
    { maxAttempts: LOGIN_MAX_ATTEMPTS_PER_SOURCE },
  ).reset();
}

/** MFA attempts are scoped to a single opaque challenge, not a global bucket. */
export function consumeAdminMfaVerificationAttempt(challengeToken: string): Promise<boolean> {
  return createScopedAdminLoginAttemptLimiter(
    databaseAdminLoginAttemptStore,
    "admin-mfa-challenge",
    challengeToken,
    { maxAttempts: MFA_MAX_ATTEMPTS_PER_CHALLENGE },
  ).consume();
}

export function resetAdminMfaVerificationAttempts(challengeToken: string): Promise<void> {
  return createScopedAdminLoginAttemptLimiter(
    databaseAdminLoginAttemptStore,
    "admin-mfa-challenge",
    challengeToken,
    { maxAttempts: MFA_MAX_ATTEMPTS_PER_CHALLENGE },
  ).reset();
}
