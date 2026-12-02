import { afterEach, describe, expect, it, vi } from "vitest";
import { getAllowedViteHosts } from "./vite";

describe("Vite development host allowlist", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to loopback hostnames only", () => {
    vi.stubEnv("VITE_ALLOWED_HOSTS", "");
    expect(getAllowedViteHosts()).toEqual(["localhost", "127.0.0.1"]);
  });

  it("parses, trims and deduplicates explicitly configured hosts", () => {
    vi.stubEnv("VITE_ALLOWED_HOSTS", "dev.example.test, localhost,dev.example.test");
    expect(getAllowedViteHosts()).toEqual(["dev.example.test", "localhost"]);
  });

  it("rejects wildcard and malformed host entries", () => {
    vi.stubEnv("VITE_ALLOWED_HOSTS", "*");
    expect(() => getAllowedViteHosts()).toThrow("wildcards are not allowed");

    vi.stubEnv("VITE_ALLOWED_HOSTS", "dev.example.test/path");
    expect(() => getAllowedViteHosts()).toThrow("wildcards are not allowed");
  });
});
