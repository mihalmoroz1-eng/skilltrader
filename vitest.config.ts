import { defineConfig } from "vitest/config";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    include: [
      "server/**/*.test.ts",
      "server/**/*.spec.ts",
      "desktop-runtime/**/*.test.ts",
      "client/**/*.test.ts",
      "client/**/*.test.tsx",
    ],
    css: true,
    coverage: {
      provider: "v8",
      include: [
        "server/_core/adminAuth.ts",
        "server/_core/requestSecurity.ts",
        "server/_core/telemetry.ts",
        "server/market-data/providers/retryFetch.ts",
      ],
      reporter: ["text", "lcov"],
      thresholds: {
        lines: 60,
        statements: 60,
        functions: 55,
        branches: 45,
        perFile: true,
      },
    },
    server: {
      deps: {
        inline: ["streamdown"],
      },
    },
  },
});
