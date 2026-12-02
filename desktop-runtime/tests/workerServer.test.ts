import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkerServer } from "../src/workerServer";

const TOKEN = "worker-token-for-local-test-0123456789";
const NOW = 1_800_000_000_000;
const REQUEST_ID = "9f1f2f1e-4b2a-4c17-8b29-9a9d2e3f4c5b";

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function workerRequest(overrides: Record<string, unknown> = {}) {
  const input = { facts: ["public market data only"] };
  return {
    protocolVersion: 1,
    requestId: REQUEST_ID,
    agentId: "research",
    task: "research_summary",
    deadlineAt: NOW + 30_000,
    inputDigest: digest(input),
    input,
    ...overrides,
  };
}

describe("SkillTrade PC local worker", () => {
  let server: ReturnType<typeof createWorkerServer>;
  let baseUrl: string;
  let fetchModel: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    fetchModel = vi.fn(async () => new Response(JSON.stringify({
      response: JSON.stringify({
        summary: "A bounded summary of supplied public facts.",
        findings: ["Only supplied facts were considered."],
        limitations: ["No external data was accessed."],
      }),
    }), { status: 200 }));

    server = createWorkerServer({
      token: TOKEN,
      model: "qwen3:4b",
      now: () => NOW,
      fetchImpl: fetchModel as unknown as typeof fetch,
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  });

  it("binds to loopback and exposes a minimal health endpoint", async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: "ok",
      runtime: "skilltrade-pc-worker",
      protocolVersion: 1,
    });
  });

  it("requires the local worker bearer token", async () => {
    const response = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(workerRequest()),
    });
    expect(response.status).toBe(401);
    expect(fetchModel).not.toHaveBeenCalled();
  });

  it("validates the input digest before invoking Ollama", async () => {
    const response = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(workerRequest({ inputDigest: "0".repeat(64) })),
    });
    expect(response.status).toBe(400);
    expect(fetchModel).not.toHaveBeenCalled();
  });

  it("uses only the fixed local Ollama endpoint and returns a digested result", async () => {
    const response = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(workerRequest()),
    });
    const result = await response.json() as {
      requestId: string;
      status: string;
      outputDigest: string;
      output: Record<string, unknown>;
    };

    expect(response.status).toBe(200);
    expect(result.requestId).toBe(REQUEST_ID);
    expect(result.status).toBe("completed");
    expect(result.outputDigest).toBe(digest(result.output));
    expect(fetchModel).toHaveBeenCalledTimes(1);
    expect(fetchModel.mock.calls[0][0]).toBe("http://127.0.0.1:11434/api/generate");
  });

  it("rejects malformed JSON and oversized requests", async () => {
    const headers = {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
    };
    const malformed = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST", headers, body: "{invalid",
    });
    expect(malformed.status).toBe(400);

    const oversized = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST", headers, body: JSON.stringify({ payload: "x".repeat(270 * 1024) }),
    });
    expect(oversized.status).toBe(413);
    expect(fetchModel).not.toHaveBeenCalled();
  });

  it("rejects unsupported routes and content types", async () => {
    const route = await fetch(`${baseUrl}/admin`);
    expect(route.status).toBe(404);

    const contentType = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "text/plain" },
      body: "{}",
    });
    expect(contentType.status).toBe(415);
  });

  it("rejects malformed or oversized local model responses", async () => {
    fetchModel.mockResolvedValueOnce(new Response("{not-json", { status: 200 }));
    const response = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(workerRequest()),
    });
    const result = await response.json() as { status: string; output: { error: string } };
    expect(result.status).toBe("rejected");
    expect(result.output.error).toBe("invalid_model_output");

    fetchModel.mockResolvedValueOnce(new Response("x".repeat(70 * 1024), { status: 200 }));
    const oversized = await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(workerRequest()),
    });
    const oversizedResult = await oversized.json() as { status: string; output: { error: string } };
    expect(oversizedResult.status).toBe("rejected");
    expect(oversizedResult.output.error).toBe("invalid_model_output");
  });

  it("never enables tools or streaming in the local model request", async () => {
    await fetch(`${baseUrl}/v1/worker/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify(workerRequest()),
    });
    const body = JSON.parse(String(fetchModel.mock.calls[0][1].body));
    expect(body.stream).toBe(false);
    expect(body.tools).toBeUndefined();
    expect(body.model).toBe("qwen3:4b");
  });
});
