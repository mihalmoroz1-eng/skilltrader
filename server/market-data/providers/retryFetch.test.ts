import { describe, expect, it, vi } from "vitest";
import { fetchWithRetry } from "./retryFetch";

const noWait = { sleep: async () => undefined };

describe("provider fetch retry policy", () => {
  it("retries a transient HTTP 5xx response and returns the successful response", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response("temporary", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const response = await fetchWithRetry(request, noWait);
    expect(response.status).toBe(200);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("retries network failures and timeouts with a bounded attempt count", async () => {
    const timeout = new Error("timed out");
    timeout.name = "TimeoutError";
    const request = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));

    const response = await fetchWithRetry(request, noWait);
    expect(response.status).toBe(200);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("does not retry HTTP 418 or a 429 without Retry-After", async () => {
    const banned = vi.fn().mockResolvedValue(new Response("", { status: 418 }));
    const limited = vi.fn().mockResolvedValue(new Response("", { status: 429 }));
    expect((await fetchWithRetry(banned, noWait)).status).toBe(418);
    expect((await fetchWithRetry(limited, noWait)).status).toBe(429);
    expect(banned).toHaveBeenCalledTimes(1);
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it("retries a 429 only when Retry-After is present and within the delay cap", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));

    const response = await fetchWithRetry(request, noWait);
    expect(response.status).toBe(200);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not retry when Retry-After exceeds the configured maximum delay", async () => {
    const request = vi.fn().mockResolvedValue(new Response("", {
      status: 429,
      headers: { "Retry-After": "10" },
    }));

    expect((await fetchWithRetry(request, { ...noWait, maxDelayMs: 1_000 })).status).toBe(429);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
