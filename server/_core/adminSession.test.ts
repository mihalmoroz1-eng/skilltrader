import { afterEach, describe, expect, it, vi } from "vitest";
import { jwtVerify } from "jose";
import { ADMIN_SESSION_TTL_MS } from "@shared/const";
import { ENV } from "./env";
import { sdk } from "./sdk";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("administrator session security", () => {
  it("requires the dedicated session secret in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", "");
    vi.stubEnv("MANUS_JWT_SECRET", "legacy-secret-that-must-not-sign-production-sessions");
    expect(ENV.cookieSecret).toBe("");
  });

  it("issues administrator JWTs with a 12-hour expiration", async () => {
    const secret = "test-session-secret-that-is-long-enough-48";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");

    const issuedAt = Math.floor(Date.now() / 1_000);
    const token = await sdk.createAdminSessionToken("Admin@Example.com");
    const verified = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });

    expect(verified.payload.role).toBe("admin");
    expect(verified.payload.email).toBe("admin@example.com");
    expect(verified.payload.exp).toBeDefined();
    expect(verified.payload.exp! - issuedAt).toBeLessThanOrEqual(ADMIN_SESSION_TTL_MS / 1_000);
    expect(verified.payload.exp! - issuedAt).toBeGreaterThan(ADMIN_SESSION_TTL_MS / 1_000 - 2);
  });
});
