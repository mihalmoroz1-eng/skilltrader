import { describe, expect, it } from "vitest";
import {
  createAdminAccountLoginLimiter,
  type AdminLoginAttemptStore,
} from "./adminLoginAttempts";

type Entry = { count: number; expiresAt: number };

function createSharedTestStore(): AdminLoginAttemptStore {
  const entries = new Map<string, Entry>();
  return {
    async consume(key, now, windowMs, maxAttempts) {
      const current = entries.get(key);
      const next = !current || current.expiresAt <= now
        ? { count: 1, expiresAt: now + windowMs }
        : { count: Math.min(maxAttempts + 1, current.count + 1), expiresAt: current.expiresAt };
      entries.set(key, next);
      return next.count <= maxAttempts;
    },
    async reset(key) {
      entries.delete(key);
    },
  };
}

describe("shared administrator account login limiter", () => {
  it("shares one attempt budget across independent application instances", async () => {
    let now = 1_000;
    const sharedStore = createSharedTestStore();
    const instanceA = createAdminAccountLoginLimiter(sharedStore, {
      maxAttempts: 3,
      windowMs: 60_000,
      now: () => now,
    });
    const instanceB = createAdminAccountLoginLimiter(sharedStore, {
      maxAttempts: 3,
      windowMs: 60_000,
      now: () => now,
    });

    await expect(instanceA.consume()).resolves.toBe(true);
    await expect(instanceB.consume()).resolves.toBe(true);
    await expect(instanceA.consume()).resolves.toBe(true);
    await expect(instanceB.consume()).resolves.toBe(false);
    await expect(instanceA.consume()).resolves.toBe(false);
  });

  it("starts a fresh window after expiry", async () => {
    let now = 1_000;
    const limiter = createAdminAccountLoginLimiter(createSharedTestStore(), {
      maxAttempts: 1,
      windowMs: 100,
      now: () => now,
    });

    await expect(limiter.consume()).resolves.toBe(true);
    await expect(limiter.consume()).resolves.toBe(false);
    now = 1_101;
    await expect(limiter.consume()).resolves.toBe(true);
  });

  it("clears the shared account bucket after successful authentication", async () => {
    const limiter = createAdminAccountLoginLimiter(createSharedTestStore(), {
      maxAttempts: 1,
    });

    await expect(limiter.consume()).resolves.toBe(true);
    await expect(limiter.consume()).resolves.toBe(false);
    await limiter.reset();
    await expect(limiter.consume()).resolves.toBe(true);
  });

  it("propagates store failures so the login route can fail closed", async () => {
    const unavailableStore: AdminLoginAttemptStore = {
      async consume() { throw new Error("database unavailable"); },
      async reset() { throw new Error("database unavailable"); },
    };
    const limiter = createAdminAccountLoginLimiter(unavailableStore);

    await expect(limiter.consume()).rejects.toThrow("database unavailable");
    await expect(limiter.reset()).rejects.toThrow("database unavailable");
  });
  it("isolates MFA verification attempts from the password-login bucket", async () => {
    let now = 5_000;
    const sharedStore = createSharedTestStore();
    const accountLimiter = createAdminAccountLoginLimiter(sharedStore, {
      maxAttempts: 2,
      now: () => now,
    });
    const mfaLimiter = createAdminAccountLoginLimiter(sharedStore, {
      bucketKey: "administrator-mfa",
      maxAttempts: 2,
      now: () => now,
    });

    await expect(accountLimiter.consume()).resolves.toBe(true);
    await expect(accountLimiter.consume()).resolves.toBe(true);
    await expect(accountLimiter.consume()).resolves.toBe(false);

    await expect(mfaLimiter.consume()).resolves.toBe(true);
    await expect(mfaLimiter.consume()).resolves.toBe(true);
    await expect(mfaLimiter.consume()).resolves.toBe(false);

    await mfaLimiter.reset();
    await expect(mfaLimiter.consume()).resolves.toBe(true);
    await expect(accountLimiter.consume()).resolves.toBe(false);
  });

  it("rejects invalid bucket identifiers before touching the store", () => {
    expect(() => createAdminAccountLoginLimiter(createSharedTestStore(), {
      bucketKey: "administrator:mfa",
    })).toThrow("Invalid administrator attempt limiter configuration");
    expect(() => createAdminAccountLoginLimiter(createSharedTestStore(), {
      bucketKey: "x".repeat(65),
    })).toThrow("Invalid administrator attempt limiter configuration");
  });

});
