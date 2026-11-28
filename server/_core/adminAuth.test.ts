import { describe, expect, it } from "vitest";
import { createAdminLoginAttemptLimiter } from "./adminAuth";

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

  it("supports clearing a successful login key", () => {
    const limiter = createAdminLoginAttemptLimiter({ maxAttempts: 1 });
    expect(limiter.consume("account:test")).toBe(true);
    expect(limiter.consume("account:test")).toBe(false);
    limiter.reset("account:test");
    expect(limiter.consume("account:test")).toBe(true);
  });
});
