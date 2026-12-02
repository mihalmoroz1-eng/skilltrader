import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "android/**",
      ".manus-logs/**",
      "third-party-licenses/**",
      "patches/**",
      "client/public/**",
      "playwright-report/**",
      "test-results/**",
      "**/*.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Type-aware rules apply to production sources. Tests are excluded from the
    // project tsconfig, so they are linted without type information for now.
    files: [
      "client/src/**/*.{ts,tsx}",
      "shared/**/*.ts",
      "server/**/*.ts",
      "desktop-runtime/src/**/*.ts",
    ],
    ignores: ["**/*.test.ts", "**/*.test.tsx", "**/tests/**"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
  {
    // Standalone Node scripts run outside the TypeScript project.
    files: ["scripts/**/*.mjs", "*.mjs", "*.cjs"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        fetch: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
    },
  },
);
