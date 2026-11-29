import { afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT } from "jose";
import { COOKIE_NAME } from "@shared/const";
import { ENV } from "./env";
import { SDKServer } from "./sdk";
import type { AdminSessionRecord, AdminSessionStore } from "../adminSessions";

afterEach(() => {
  vi.unstubAllEnvs();
});

let testSdk: SDKServer;
let testStore: AdminSessionStore;

function requestWithCookie(token?: string) {
  return {
    path: "/api/trpc",
    headers: {
      cookie: token ? `${COOKIE_NAME}=${token}` : "",
    },
  } as Parameters<SDKServer["authenticateRequest"]>[0];
}

describe("request authentication — private single-owner access", () => {
  const secret = "test-admin-session-secret-at-least-32-characters";

  function configure(email = "owner@example.com") {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("SKILL_TRADER_ADMIN_EMAIL", email);

    const sessions = new Map<string, AdminSessionRecord & { revokedAt?: number }>();
    const store: AdminSessionStore = {
      async create(session) { sessions.set(session.id, session); },
      async isActive(id, now) {
        const session = sessions.get(id);
        return Boolean(session && session.expiresAt > now && session.revokedAt === undefined);
      },
      async revoke(id, now) {
        const session = sessions.get(id);
        if (session && session.revokedAt === undefined) session.revokedAt = now;
      },
    };
    testStore = store;
    testSdk = new SDKServer(undefined, store);
  }

  it("rejects requests without a session cookie", async () => {
    configure();

    await expect(testSdk.authenticateRequest(requestWithCookie()))
      .rejects.toThrow("Invalid session cookie");
  });

  it("rejects a validly signed non-admin session", async () => {
    configure();
    vi.stubEnv("MANUS_JWT_SECRET", secret);
    const token = await testSdk.signSession({
      openId: "ordinary-user",
      appId: ENV.appId,
      name: "Ordinary user",
    });

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Administrator session required");
  });

  it("rejects an administrator token when its email differs from the configured owner", async () => {
    configure("owner@example.com");
    const token = await testSdk.createAdminSessionToken("attacker@example.com");

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Administrator session required");
  });

  it("accepts only the configured owner administrator session", async () => {
    configure("OWNER@example.com");
    const token = await testSdk.createAdminSessionToken("owner@example.com");

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .resolves.toMatchObject({
        openId: expect.stringMatching(/^admin_/),
        email: "owner@example.com",
        role: "admin",
      });
  });
  it("rejects an expired administrator session", async () => {
    configure();
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      openId: "admin_expired",
      appId: ENV.appId,
      name: "Administrator",
      email: "owner@example.com",
      role: "admin",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(now - 7_200)
      .setExpirationTime(now - 3_600)
      .sign(new TextEncoder().encode(secret));

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Invalid session cookie");
  });

  it("rejects a legacy stateless administrator JWT without a persisted session id", async () => {
    configure();
    const token = await new SignJWT({
      openId: "admin_owner",
      appId: ENV.appId,
      name: "Administrator",
      email: "owner@example.com",
      role: "admin",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setExpirationTime("12h")
      .sign(new TextEncoder().encode(secret));

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Invalid session cookie");
  });

  it("rejects a token whose role claim is changed to a non-admin value", async () => {
    configure();
    const token = await new SignJWT({
      openId: "admin_owner",
      appId: ENV.appId,
      name: "Administrator",
      email: "owner@example.com",
      role: "user",
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setExpirationTime("12h")
      .sign(new TextEncoder().encode(secret));

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Invalid session cookie");
  });

  it("revokes the server-side session and rejects replay of the same signed JWT", async () => {
    configure();
    const token = await testSdk.createAdminSessionToken("owner@example.com");
    const request = requestWithCookie(token);

    await expect(testSdk.authenticateRequest(request)).resolves.toMatchObject({ role: "admin" });
    await expect(testSdk.revokeAdminSessionFromRequest(request)).resolves.toBe(true);
    await expect(new SDKServer(undefined, testStore).authenticateRequest(request)).rejects.toThrow("Invalid session cookie");
  });

  it("does not issue a JWT when persistent session creation fails", async () => {
    configure();
    const unavailableStore: AdminSessionStore = {
      async create() { throw new Error("unavailable"); },
      async isActive() { return false; },
      async revoke() {},
    };
    const unavailableSdk = new SDKServer(undefined, unavailableStore);

    await expect(unavailableSdk.createAdminSessionToken("owner@example.com"))
      .rejects.toThrow("unavailable");
  });

  it("fails closed when the session store cannot confirm an administrator session", async () => {
    configure();
    const token = await testSdk.createAdminSessionToken("owner@example.com");
    const unavailableStore: AdminSessionStore = {
      async create() { throw new Error("unavailable"); },
      async isActive() { throw new Error("unavailable"); },
      async revoke() { throw new Error("unavailable"); },
    };
    testSdk = new SDKServer(undefined, unavailableStore);

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Invalid session cookie");
  });

  it("does not fall back to the legacy platform secret for application sessions in production", async () => {
    configure();
    const token = await testSdk.createAdminSessionToken("owner@example.com");
    vi.stubEnv("AUTH_SESSION_SECRET", "");
    vi.stubEnv("MANUS_JWT_SECRET", secret);

    await expect(testSdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Invalid session cookie");
  });

});
