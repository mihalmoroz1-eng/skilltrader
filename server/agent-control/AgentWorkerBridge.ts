import { createHash, randomUUID } from "node:crypto";
import {
  agentWorkerRequestSchema,
  agentWorkerResponseSchema,
  type AgentWorkerRequest,
  type AgentWorkerResponse,
} from "@shared/agentWorkerContract";

const MAX_RESPONSE_BYTES = 300 * 1024;

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}
const MAX_TIMEOUT_MS = 120_000;

async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new AgentWorkerBridgeError("invalid_response");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new AgentWorkerBridgeError("invalid_response");
  }
}

export class AgentWorkerBridgeError extends Error {
  constructor(readonly code: "invalid_endpoint" | "invalid_token" | "timeout" | "unavailable" | "http_error" | "invalid_response" | "deadline_exceeded") {
    super(`Agent worker bridge failed: ${code}`);
    this.name = "AgentWorkerBridgeError";
  }
}

function validateLoopbackEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AgentWorkerBridgeError("invalid_endpoint");
  }
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash) {
    throw new AgentWorkerBridgeError("invalid_endpoint");
  }
  return url;
}

export class AgentWorkerBridge {
  private readonly endpoint: URL;

  constructor(
    endpoint: string,
    private readonly bearerToken: string,
    private readonly now: () => number = Date.now,
    private readonly requestId: () => string = randomUUID,
  ) {
    this.endpoint = validateLoopbackEndpoint(endpoint);
    if (bearerToken.trim().length < 32 || /\s/u.test(bearerToken)) {
      throw new AgentWorkerBridgeError("invalid_token");
    }
  }

  async execute(
    requestInput: Omit<AgentWorkerRequest, "protocolVersion" | "inputDigest" | "requestId">,
  ): Promise<AgentWorkerResponse> {
    const deadlineAt = requestInput.deadlineAt;
    const remainingMs = deadlineAt - this.now();
    if (remainingMs <= 0) throw new AgentWorkerBridgeError("deadline_exceeded");

    const request = agentWorkerRequestSchema.parse({
      ...requestInput,
      protocolVersion: 1,
      requestId: this.requestId(),
      inputDigest: sha256Json(requestInput.input),
    });
    const timeoutMs = Math.min(remainingMs, MAX_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(new URL("/v1/worker/execute", this.endpoint), {
        method: "POST",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.bearerToken}`,
        },
        body: JSON.stringify(request),
      });
      if (response.status >= 300 && response.status < 400) {
        throw new AgentWorkerBridgeError("http_error");
      }
      if (!response.ok) throw new AgentWorkerBridgeError("http_error");

      const contentLength = Number(response.headers.get("content-length") ?? "0");
      if (contentLength > MAX_RESPONSE_BYTES) throw new AgentWorkerBridgeError("invalid_response");
      const body = await readBoundedResponseBody(response, MAX_RESPONSE_BYTES);

      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new AgentWorkerBridgeError("invalid_response");
      }
      let result: AgentWorkerResponse;
      try {
        result = agentWorkerResponseSchema.parse(parsed);
      } catch {
        throw new AgentWorkerBridgeError("invalid_response");
      }
      if (result.requestId !== request.requestId || result.outputDigest !== sha256Json(result.output)) {
        throw new AgentWorkerBridgeError("invalid_response");
      }
      return result;
    } catch (error) {
      if (error instanceof AgentWorkerBridgeError) throw error;
      if (controller.signal.aborted) throw new AgentWorkerBridgeError("timeout");
      throw new AgentWorkerBridgeError("unavailable");
    } finally {
      clearTimeout(timer);
    }
  }
}
