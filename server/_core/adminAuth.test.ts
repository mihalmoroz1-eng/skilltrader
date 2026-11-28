import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAdminLoginAttemptLimiter, verifyAdminCredentials } from "./adminAuth";

const scrypt = promisify(scryptCallback);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("administrator login attempt limiter", () => {
  it("blocks after the configured number of attempts and resets after the window", () => {
    let now = 1_000;
    const limiter = createAdminLoginAttemptLimiter({
      windowMs: 60_000,
      maxAttempts: 3,
      now: () => now,
    });

    expect(limiter.consume("ip:one")).toBe(true);
    expect(limiter.consume("ip:one")).toBe(true);
    expect(limiter.consume("ip:one")).toBe(true);
    expect(limiter.consume("ip:one")).toBe(false);

    now += 60_001;
    expect(limiter.consume("ip:one")).toBe(true);
  });

  it("bounds tracked keys and prunes expired entries", () => {
    let now = 0;
    const limiter = createAdminLoginAttemptLimiter({
      windowMs: 100,
      maxTrackedKeys: 2,
      now: () => now,
    });

    expect(limiter.consume("one")).toBe(true);
    expect(limiter.consume("two")).toBe(true);
    expect(limiter.size).toBe(2);

    now = 101;
    expect(limiter.consume("three")).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it("fails closed at capacity without evicting active lockout entries", () => {
    let now = 0;
    const limiter = createAdminLoginAttemptLimiter({
      windowMs: 100,
      maxAttempts: 1,
      maxTrackedKeys: 2,
      now: () => now,
    });

    expect(limiter.consume("one")).toBe(true);
    expect(limiter.consume("two")).toBe(true);
    expect(limiter.consume("three")).toBe(false);
    expect(limiter.size).toBe(2);
    expect(limiter.consume("one")).toBe(false);

    now = 101;
    expect(limiter.consume("three")).toBe(true);
  });

  it("supports a higher shared administrator-account budget than the per-IP budget", () => {
    let now = 0;
    const perAccount = createAdminLoginAttemptLimiter({
      windowMs: 900_000,
      maxAttempts: 60,
      maxTrackedKeys: 1,
      now: () => now,
    });

    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect(perAccount.consume("administrator-account")).toBe(true);
    }
    expect(perAccount.consume("administrator-account")).toBe(false);
    expect(perAccount.size).toBe(1);

    now = 900_001;
    expect(perAccount.consume("administrator-account")).toBe(true);
  });

  it("supports clearing a successful login key", () => {
    const limiter = createAdminLoginAttemptLimiter({ maxAttempts: 1 });
    expect(limiter.consume("account:test")).toBe(true);
    expect(limiter.consume("account:test")).toBe(false);
    limiter.reset("account:test");
    expect(limiter.consume("account:test")).toBe(true);
  });
});

describe("administrator credentials", () => {
  it("verifies the configured email and scrypt password hash without exposing credentials", async () => {
    const password = "test-admin-password";
    const salt = randomBytes(16).toString("hex");
    const digest = (await scrypt(password, salt, 64)) as Buffer;

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", "test-session-secret-that-is-long-enough-48");
    vi.stubEnv("SKILL_TRADER_ADMIN_EMAIL", "admin@example.com");
    vi.stubEnv("SKILL_TRADER_ADMIN_PASSWORD_HASH", `scrypt$${salt}$${digest.toString("hex")}`);

    await expect(verifyAdminCredentials(" ADMIN@example.com ", password)).resolves.toBe(true);
    await expect(verifyAdminCredentials("other@example.com", password)).resolves.toBe(false);
    await expect(verifyAdminCredentials("admin@example.com", "wrong-password")).resolves.toBe(false);
  });
});
