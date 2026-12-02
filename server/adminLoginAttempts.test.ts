import { describe, expect, it } from "vitest";
import {
  createScopedAdminLoginAttemptLimiter,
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

describe("scoped administrator login throttling", () => {
  it("isolates network-source buckets and hashes identifiers before persistence", async () => {
    const entries = new Map<string, Entry>();
    const store = createSharedTestStore();
    const sourceA = createScopedAdminLoginAttemptLimiter(store, "admin-login-source", "203.0.113.10", {
      maxAttempts: 2,
      now: () => 1_000,
    });
    const sourceB = createScopedAdminLoginAttemptLimiter(store, "admin-login-source", "203.0.113.11", {
      maxAttempts: 2,
      now: () => 1_000,
    });

    await expect(sourceA.consume()).resolves.toBe(true);
    await expect(sourceA.consume()).resolves.toBe(true);
    await expect(sourceA.consume()).resolves.toBe(false);
    await expect(sourceB.consume()).resolves.toBe(true);

    // The in-memory store only receives fixed-length digests, never raw IPs.
    const recordingStore: AdminLoginAttemptStore = {
      async consume(key) {
        entries.set(key, { count: 1, expiresAt: 10_000 });
        return true;
      },
      async reset(key) {
        entries.delete(key);
      },
    };
    await createScopedAdminLoginAttemptLimiter(
      recordingStore, "admin-login-source", "203.0.113.10", { maxAttempts: 1 },
    ).consume();
    expect([...entries.keys()]).toHaveLength(1);
    expect([...entries.keys()][0]).toMatch(/^[a-f0-9]{64}$/u);
    expect([...entries.keys()][0]).not.toContain("203.0.113");
  });

  it("starts a fresh window after expiry", async () => {
    let now = 1_000;
    const limiter = createScopedAdminLoginAttemptLimiter(
      createSharedTestStore(), "admin-login-source", "198.51.100.5",
      { maxAttempts: 1, windowMs: 100, now: () => now },
    );

    await expect(limiter.consume()).resolves.toBe(true);
    await expect(limiter.consume()).resolves.toBe(false);
    now = 1_101;
    await expect(limiter.consume()).resolves.toBe(true);
  });

  it("resets only the matching source bucket", async () => {
    const store = createSharedTestStore();
    const sourceA = createScopedAdminLoginAttemptLimiter(store, "admin-login-source", "198.51.100.7", {
      maxAttempts: 1,
    });
    const sourceB = createScopedAdminLoginAttemptLimiter(store, "admin-login-source", "198.51.100.8", {
      maxAttempts: 1,
    });

    await sourceA.consume();
    await sourceB.consume();
    await sourceA.reset();
    await expect(sourceA.consume()).resolves.toBe(true);
    await expect(sourceB.consume()).resolves.toBe(false);
  });

  it("isolates MFA attempts by opaque challenge identifier", async () => {
    const store = createSharedTestStore();
    const challengeA = createScopedAdminLoginAttemptLimiter(store, "admin-mfa-challenge", "challenge-a", {
      maxAttempts: 2,
    });
    const challengeB = createScopedAdminLoginAttemptLimiter(store, "admin-mfa-challenge", "challenge-b", {
      maxAttempts: 2,
    });

    await expect(challengeA.consume()).resolves.toBe(true);
    await expect(challengeA.consume()).resolves.toBe(true);
    await expect(challengeA.consume()).resolves.toBe(false);
    await expect(challengeB.consume()).resolves.toBe(true);
  });

  it("propagates store failures so the route can fail closed", async () => {
    const unavailableStore: AdminLoginAttemptStore = {
      async consume() { throw new Error("database unavailable"); },
      async reset() { throw new Error("database unavailable"); },
    };
    const limiter = createScopedAdminLoginAttemptLimiter(
      unavailableStore, "admin-login-source", "192.0.2.1", { maxAttempts: 1 },
    );

    await expect(limiter.consume()).rejects.toThrow("database unavailable");
    await expect(limiter.reset()).rejects.toThrow("database unavailable");
  });

  it("rejects invalid limiter configuration", () => {
    const store = createSharedTestStore();
    expect(() => createScopedAdminLoginAttemptLimiter(store, "Invalid Scope", "source", {
      maxAttempts: 1,
    })).toThrow("Invalid administrator attempt limiter configuration");
    expect(() => createScopedAdminLoginAttemptLimiter(store, "scope", " ", {
      maxAttempts: 1,
    })).toThrow("Invalid administrator attempt limiter configuration");
  });
});
