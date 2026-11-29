import { afterEach, describe, expect, it, vi } from "vitest";
import { jwtVerify, SignJWT } from "jose";
import { ADMIN_SESSION_TTL_MS, ONE_YEAR_MS } from "@shared/const";
import { ENV } from "./env";
import { SDKServer, sdk } from "./sdk";
import type { AdminSessionRecord, AdminSessionStore } from "../adminSessions";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("administrator session security", () => {
  it("requires a dedicated administrator secret in production while retaining the legacy platform key", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", "");
    vi.stubEnv("MANUS_JWT_SECRET", "legacy-secret-that-must-not-sign-production-admin-sessions");

    expect(ENV.adminSessionSecret).toBe("");
    // An explicitly empty AUTH_SESSION_SECRET stays empty; cron validation
    // uses the separate legacySessionSecret property.
    expect(ENV.cookieSecret).toBe("");
    expect(ENV.legacySessionSecret).toBe("legacy-secret-that-must-not-sign-production-admin-sessions");
  });

  it("issues administrator JWTs with a 12-hour expiration and verifies the short-lived token", async () => {
    const secret = "test-session-secret-that-is-long-enough-48";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");

    const issuedAt = Math.floor(Date.now() / 1_000);
    const sessions = new Map<string, AdminSessionRecord>();
    const store: AdminSessionStore = {
      async create(session) { sessions.set(session.id, session); },
      async isActive(id, now) {
        const session = sessions.get(id);
        return Boolean(session && session.expiresAt > now);
      },
      async revoke() {},
    };
    const testSdk = new SDKServer(undefined, store);
    const token = await testSdk.createAdminSessionToken("Admin@Example.com");
    expect([...sessions.values()][0]?.mfaVerified).toBe(false);
    const verified = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
    });

    expect(verified.payload.role).toBe("admin");
    expect(verified.payload.email).toBe("admin@example.com");
    expect(verified.payload.iat).toBeDefined();
    expect(verified.payload.exp).toBeDefined();
    expect(verified.payload.exp! - verified.payload.iat!).toBeLessThanOrEqual(ADMIN_SESSION_TTL_MS / 1_000);
    expect(verified.payload.exp! - issuedAt).toBeLessThanOrEqual(ADMIN_SESSION_TTL_MS / 1_000);
    expect(verified.payload.exp! - issuedAt).toBeGreaterThan(ADMIN_SESSION_TTL_MS / 1_000 - 2);
    await expect(testSdk.verifySession(token)).resolves.toMatchObject({ role: "admin", email: "admin@example.com" });
  });

  it("marks a session as MFA-verified only when the caller confirms a completed challenge", async () => {
    const secret = "test-session-secret-that-is-long-enough-48";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");

    const created: AdminSessionRecord[] = [];
    const store: AdminSessionStore = {
      async create(session) { created.push(session); },
      async isActive() { return true; },
      async revoke() {},
    };
    const testSdk = new SDKServer(undefined, store);

    await testSdk.createAdminSessionToken("admin@example.com", { mfaVerified: true });

    expect(created).toHaveLength(1);
    expect(created[0]?.mfaVerified).toBe(true);
  });

  it("rejects older long-lived administrator tokens", async () => {
    const secret = "test-session-secret-that-is-long-enough-48";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");

    const token = await sdk.signSession({
      openId: "admin_legacy",
      appId: "skilltrader-test",
      name: "Administrator",
      email: "admin@example.com",
      role: "admin",
    }, { expiresInMs: ONE_YEAR_MS });

    await expect(sdk.verifySession(token)).resolves.toBeNull();
  });

  it("accepts a legacy platform JWT only when explicitly verifying a scheduled callback", async () => {
    const legacySecret = "legacy-session-key-that-is-at-least-32-characters";
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SESSION_SECRET", "dedicated-app-session-key-that-is-at-least-32");
    vi.stubEnv("MANUS_JWT_SECRET", legacySecret);
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");

    const token = await new SignJWT({
      openId: "cron_test_task",
      appId: "skilltrader-test",
      name: "Scheduled Task",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(legacySecret));

    await expect(sdk.verifySession(token)).resolves.toBeNull();
    await expect(sdk.verifySession(token, { allowLegacySecret: true }))
      .resolves.toMatchObject({ openId: "cron_test_task", appId: "skilltrader-test" });
  });
});
