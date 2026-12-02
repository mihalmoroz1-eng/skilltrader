import { describe, expect, it } from "vitest";
import {
  evaluateDevelopmentAction,
  validateDevelopmentWritePath,
} from "../AutonomousDevelopmentPolicy";

describe("Autonomous Development policy", () => {
  it("allows only read, planning and isolated validation actions automatically", () => {
    expect(evaluateDevelopmentAction("repository.read").decision).toBe("allow");
    expect(evaluateDevelopmentAction("task.propose").decision).toBe("allow");
    expect(evaluateDevelopmentAction("sandbox.test").decision).toBe("allow");
  });

  it("requires owner approval for writes and external repository changes", () => {
    for (const action of [
      "sandbox.write",
      "github.push",
      "github.pull_request",
      "dependency.change",
      "workflow.change",
      "migration.apply",
    ] as const) {
      expect(evaluateDevelopmentAction(action).decision).toBe("require_approval");
    }
  });

  it("always denies merge, production deployment and trading capabilities", () => {
    for (const action of [
      "production.deploy",
      "git.merge_main",
      "trading.live",
      "exchange.order",
      "credentials.read",
    ] as const) {
      expect(evaluateDevelopmentAction(action).decision).toBe("deny");
    }
  });

  it("allows a file only when it is inside the exact owner-approved scope", () => {
    expect(validateDevelopmentWritePath("server/agent-control/example.ts", [
      "server/agent-control/",
    ]).decision).toBe("allow");
    expect(validateDevelopmentWritePath("server/agent-control-old/example.ts", [
      "server/agent-control/",
    ]).decision).toBe("deny");
    expect(validateDevelopmentWritePath("README.md", ["README.md"]).decision).toBe("allow");
  });

  it("rejects traversal, absolute paths, Windows paths and empty path segments", () => {
    for (const candidate of [
      "../outside.ts",
      "server/../outside.ts",
      "/etc/passwd",
      "C:/Windows/win.ini",
      "server\\agent-control\\file.ts",
      "server//file.ts",
      "./README.md",
    ]) {
      expect(validateDevelopmentWritePath(candidate, ["server/", "README.md"]).decision).toBe("deny");
    }
  });

  it("blocks secrets and generated/dependency directories even when in scope", () => {
    for (const candidate of [
      ".env",
      "config/.env.production",
      "keys/private.pem",
      "credentials.json",
      ".git/config",
      "node_modules/pkg/index.js",
      "dist/index.js",
    ]) {
      expect(validateDevelopmentWritePath(candidate, [
        ".",
        "config/",
        "keys/",
        "credentials.json",
        ".git/",
        "node_modules/",
        "dist/",
      ]).decision).toBe("deny");
    }
  });

  it("requires owner approval for workflows, migrations, mobile and dependency manifests", () => {
    expect(validateDevelopmentWritePath(".github/workflows/ci.yml", [
      ".github/",
    ]).decision).toBe("require_approval");
    expect(validateDevelopmentWritePath("drizzle/0014.sql", [
      "drizzle/",
    ]).decision).toBe("require_approval");
    expect(validateDevelopmentWritePath("android/app/build.gradle", [
      "android/",
    ]).decision).toBe("require_approval");
    expect(validateDevelopmentWritePath("package.json", [
      "package.json",
    ]).decision).toBe("require_approval");
  });

  it("fails closed for malformed scopes and paths", () => {
    expect(validateDevelopmentWritePath("src/file.ts", ["../src/"]).decision).toBe("deny");
    expect(validateDevelopmentWritePath("", ["src/"]).decision).toBe("deny");
    expect(validateDevelopmentWritePath("a".repeat(513), ["src/"]).decision).toBe("deny");
  });
});
