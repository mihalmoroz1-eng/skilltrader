import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyAdminCredentials } from "./adminAuth";

const scrypt = promisify(scryptCallback);

afterEach(() => {
  vi.unstubAllEnvs();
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
