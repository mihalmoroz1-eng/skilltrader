import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeAdminAccountLoginAttempt,
  createInMemoryAdminLoginAttemptStore,
  resetAdminAccountLoginAttempts,
} from "./adminLoginAttempts";
import { adminSessionStoreForEnvironment, createInMemoryAdminSessionStore } from "./adminSessions";
import { adminMfaStore } from "./adminMfaStore";
import { isAdminAuthDemoMode } from "./_core/adminAuthMode";

describe("demo mode without a database", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("throttles login attempts per bucket and forgets them after the window", async () => {
    let now = 1_000;
    const store = createInMemoryAdminLoginAttemptStore();
    const options = { windowMs: 60_000, maxAttempts: 2 };

    await expect(store.consume("bucket-a", now, options.windowMs, options.maxAttempts)).resolves.toBe(true);
    await expect(store.consume("bucket-a", now, options.windowMs, options.maxAttempts)).resolves.toBe(true);
    await expect(store.consume("bucket-a", now, options.windowMs, options.maxAttempts)).resolves.toBe(false);
    // A different source keeps its own budget.
    await expect(store.consume("bucket-b", now, options.windowMs, options.maxAttempts)).resolves.toBe(true);

    now += 60_001;
    await expect(store.consume("bucket-a", now, options.windowMs, options.maxAttempts)).resolves.toBe(true);
  });

  it("clears a bucket on reset", async () => {
    const store = createInMemoryAdminLoginAttemptStore();
    const consume = () => store.consume("bucket", 1_000, 60_000, 1);
    await expect(consume()).resolves.toBe(true);
    await expect(consume()).resolves.toBe(false);
    await store.reset("bucket");
    await expect(consume()).resolves.toBe(true);
  });

  it("keeps admin login attempt accounting working without DATABASE_URL", async () => {
    const source = "203.0.113.7";
    await expect(consumeAdminAccountLoginAttempt(source)).resolves.toBe(true);
    await expect(resetAdminAccountLoginAttempts(source)).resolves.toBeUndefined();
    await expect(consumeAdminAccountLoginAttempt(source)).resolves.toBe(true);
  });

  it("stores, checks and revokes admin sessions in memory", async () => {
    const store = createInMemoryAdminSessionStore();
    const session = { id: "session-1", email: "admin@example.com", expiresAt: 5_000, createdAt: 1_000, mfaVerified: false };

    await store.create(session);
    await expect(store.isActive("session-1", 4_999)).resolves.toBe(true);
    await expect(store.isActive("session-1", 5_000)).resolves.toBe(false);
    await expect(store.isActive("missing", 1_000)).resolves.toBe(false);

    await store.revoke("session-1", 2_000);
    await expect(store.isActive("session-1", 2_001)).resolves.toBe(false);
  });

  it("reports MFA as unavailable instead of blocking login", async () => {
    await expect(adminMfaStore.status()).resolves.toEqual({ configured: false, enabled: false });
  });
});

describe("admin authentication mode detection", () => {
  it("allows demo mode only without a database outside production", () => {
    expect(isAdminAuthDemoMode({ NODE_ENV: "development" })).toBe(true);
    expect(isAdminAuthDemoMode({ NODE_ENV: "test" })).toBe(true);
    expect(isAdminAuthDemoMode({ NODE_ENV: "development", DATABASE_URL: "mysql://db" })).toBe(false);
    expect(isAdminAuthDemoMode({ NODE_ENV: "production" })).toBe(false);
    expect(isAdminAuthDemoMode({ NODE_ENV: "production", DATABASE_URL: "mysql://db" })).toBe(false);
  });
});

describe("production without a database fails closed", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("refuses to report MFA as disabled", async () => {
    await expect(adminMfaStore.status()).rejects.toThrow(/MFA database is unavailable/u);
  });

  it("refuses to throttle or reset logins in memory", async () => {
    await expect(consumeAdminAccountLoginAttempt("203.0.113.9")).rejects.toThrow(
      /login limiter database is unavailable/u,
    );
    await expect(resetAdminAccountLoginAttempts("203.0.113.9")).rejects.toThrow(
      /login limiter database is unavailable/u,
    );
  });

  it("refuses to create administrator sessions in memory", async () => {
    const store = adminSessionStoreForEnvironment();
    await expect(store.create({
      id: "session-prod",
      email: "admin@example.com",
      expiresAt: 10_000,
      createdAt: 1_000,
      mfaVerified: false,
    })).rejects.toThrow(/session database is unavailable/u);
  });
});
