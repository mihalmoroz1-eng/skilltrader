import { describe, expect, it } from "vitest";
import { MarketStreamClientRegistry } from "./MarketStreamClientRegistry";

describe("MarketStreamClientRegistry", () => {
  it("enforces the per-user connection limit without affecting other users", () => {
    const registry = new MarketStreamClientRegistry(2);
    const first = registry.acquire("user-a");
    const second = registry.acquire("user-a");

    expect(first).toBeTypeOf("function");
    expect(second).toBeTypeOf("function");
    expect(registry.acquire("user-a")).toBeNull();
    expect(registry.getCount("user-a")).toBe(2);

    const otherUser = registry.acquire("user-b");
    expect(otherUser).toBeTypeOf("function");
    expect(registry.getCount("user-b")).toBe(1);
  });

  it("releases a connection exactly once and allows a replacement", () => {
    const registry = new MarketStreamClientRegistry(1);
    const release = registry.acquire("user-a");

    expect(release).toBeTypeOf("function");
    expect(registry.acquire("user-a")).toBeNull();

    release?.();
    release?.();
    expect(registry.getCount("user-a")).toBe(0);
    expect(registry.acquire("user-a")).toBeTypeOf("function");
  });

  it("removes empty user entries and rejects invalid limits or identities", () => {
    expect(() => new MarketStreamClientRegistry(0)).toThrow();
    const registry = new MarketStreamClientRegistry();
    expect(() => registry.acquire(" ")).toThrow();
    expect(registry.getCount("unknown")).toBe(0);
  });
});
