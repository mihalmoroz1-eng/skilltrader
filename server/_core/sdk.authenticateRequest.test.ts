import { afterEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "@shared/const";
import { ENV } from "./env";
import { sdk } from "./sdk";

afterEach(() => {
  vi.unstubAllEnvs();
});

function requestWithCookie(token?: string) {
  return {
    path: "/api/trpc",
    headers: {
      cookie: token ? `${COOKIE_NAME}=${token}` : "",
    },
  } as Parameters<typeof sdk.authenticateRequest>[0];
}

describe("request authentication — private single-owner access", () => {
  const secret = "test-admin-session-secret-at-least-32-characters";

  function configure(email = "owner@example.com") {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MANUS_PROJECT_ID", "skilltrader-test");
    vi.stubEnv("AUTH_SESSION_SECRET", secret);
    vi.stubEnv("SKILL_TRADER_ADMIN_EMAIL", email);
  }

  it("rejects requests without a session cookie", async () => {
    configure();

    await expect(sdk.authenticateRequest(requestWithCookie()))
      .rejects.toThrow("Invalid session cookie");
  });

  it("rejects a validly signed non-admin session", async () => {
    configure();
    vi.stubEnv("MANUS_JWT_SECRET", secret);
    const token = await sdk.signSession({
      openId: "ordinary-user",
      appId: ENV.appId,
      name: "Ordinary user",
    });

    await expect(sdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Administrator session required");
  });

  it("rejects an administrator token when its email differs from the configured owner", async () => {
    configure("owner@example.com");
    const token = await sdk.createAdminSessionToken("attacker@example.com");

    await expect(sdk.authenticateRequest(requestWithCookie(token)))
      .rejects.toThrow("Administrator session required");
  });

  it("accepts only the configured owner administrator session", async () => {
    configure("OWNER@example.com");
    const token = await sdk.createAdminSessionToken("owner@example.com");

    await expect(sdk.authenticateRequest(requestWithCookie(token)))
      .resolves.toMatchObject({
        openId: expect.stringMatching(/^admin_/),
        email: "owner@example.com",
        role: "admin",
      });
  });
});
