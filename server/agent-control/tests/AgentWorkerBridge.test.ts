import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentWorkerBridge, AgentWorkerBridgeError } from "../AgentWorkerBridge";

const TOKEN = "w".repeat(48);
const REQUEST_ID = "9f1f2f1e-4b2a-4c17-8b29-9a9d2e3f4c5b";

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AgentWorkerBridge", () => {
  it("rejects non-loopback endpoints and weak worker tokens", () => {
    expect(() => new AgentWorkerBridge("http://worker.internal:9000", TOKEN)).toThrow(AgentWorkerBridgeError);
    expect(() => new AgentWorkerBridge("https://127.0.0.1:9000", TOKEN)).toThrow(AgentWorkerBridgeError);
    expect(() => new AgentWorkerBridge("http://127.0.0.1:9000", "short")).toThrow(AgentWorkerBridgeError);
  });

  it("rejects expired deadlines before making a request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 10_000);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 10_000,
      input: { facts: ["public-market-data"] },
    })).rejects.toMatchObject({ code: "deadline_exceeded" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects credential-bearing inputs before network access", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 1_000);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { publicFacts: [], exchangeApiKey: "must-not-leave-process" },
    })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects credentials hidden beyond the maximum nesting depth before network access", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let nested: Record<string, unknown> = { apiKey: "must-not-leave-process" };
    for (let index = 0; index < 14; index += 1) nested = { child: nested };

    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 1_000);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { nested },
    })).rejects.toThrow(/forbidden credential field/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects deeply nested response payloads instead of truncating security inspection", async () => {
    let nested: Record<string, unknown> = { summary: "bounded result" };
    for (let index = 0; index < 14; index += 1) nested = { child: nested };
    const output = { nested };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      protocolVersion: 1,
      requestId: REQUEST_ID,
      status: "completed",
      outputDigest: digest(output),
      output,
      warnings: [],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 1_000, () => REQUEST_ID);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { facts: [] },
    })).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("sends a bounded authenticated request and validates its correlated response", async () => {
    const fetchMock = vi.fn(async (_url: URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { requestId: string };
      const output = { summary: "Historical public data only" };
      return new Response(JSON.stringify({
        protocolVersion: 1,
        requestId: request.requestId,
        status: "completed",
        outputDigest: digest(output),
        output,
        warnings: [],
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const bridge = new AgentWorkerBridge(
      "http://127.0.0.1:9000",
      TOKEN,
      () => 1_000,
      () => REQUEST_ID,
    );
    const result = await bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { facts: ["public-market-data"] },
    });

    expect(result.status).toBe("completed");
    expect(result.requestId).toBe(REQUEST_ID);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("rejects oversized streamed responses without buffering the full body", async () => {
    const fetchMock = vi.fn(async () => new Response("x".repeat(300 * 1024 + 1), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 1_000, () => REQUEST_ID);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { facts: [] },
    })).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("rejects a response that belongs to another request", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      protocolVersion: 1,
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      status: "completed",
      outputDigest: digest({ ok: true }),
      output: { ok: true },
      warnings: [],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const bridge = new AgentWorkerBridge("http://127.0.0.1:9000", TOKEN, () => 1_000, () => REQUEST_ID);
    await expect(bridge.execute({
      agentId: "research",
      task: "research_summary",
      deadlineAt: 5_000,
      input: { facts: [] },
    })).rejects.toMatchObject({ code: "invalid_response" });
  });
});
