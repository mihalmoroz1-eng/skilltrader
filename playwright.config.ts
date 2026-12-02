import { defineConfig } from "@playwright/test";
import { scryptSync } from "node:crypto";

// Deterministic administrator credentials for the end-to-end run. The hash is
// generated here so no secret is stored in the repository.
const E2E_PASSWORD = "e2e-password-123";
const E2E_SALT = "0123456789abcdef0123456789abcdef";
const E2E_PASSWORD_HASH = `scrypt$${E2E_SALT}$${scryptSync(E2E_PASSWORD, E2E_SALT, 64).toString("hex")}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node node_modules/tsx/dist/cli.mjs server/_core/index.ts",
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "ignore",
    env: {
      NODE_ENV: "development",
      PORT: "3100",
      SKILL_TRADER_ADMIN_EMAIL: "e2e@example.com",
      SKILL_TRADER_ADMIN_PASSWORD_HASH: E2E_PASSWORD_HASH,
      AUTH_SESSION_SECRET: "e2e-session-secret-value-at-least-32-characters",
    },
  },
});
