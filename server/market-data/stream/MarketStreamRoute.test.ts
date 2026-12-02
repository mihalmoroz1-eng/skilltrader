import { createServer, type Server } from "node:http";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketStreamClientRegistry } from "./MarketStreamClientRegistry";
import { createMarketStreamHandler } from "./MarketStreamRoute";
import type { MarketStreamKey, MarketStreamListener } from "./MarketStreamTypes";

type TestManager = {
  subscribe: (key: MarketStreamKey, listener: MarketStreamListener) => Promise<() => void>;
};

async function startRoute(options: {
  authenticate?: () => Promise<{ openId: string }>;
  manager?: TestManager;
  clients?: MarketStreamClientRegistry;
} = {}) {
  const app = express();
  const authenticate = options.authenticate ?? vi.fn(async () => ({ openId: "user-1" }));
  const manager = options.manager ?? {
    subscribe: vi.fn(async () => () => undefined),
  };
  const clients = options.clients ?? new MarketStreamClientRegistry(5);
  app.get("/api/market-stream", createMarketStreamHandler({
    authenticate: () => authenticate(),
    managers: new Map([["binance", manager]]),
    clients,
    production: false,
    onProviderError: vi.fn(),
  }));

  const server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port");
  const origin = `http://127.0.0.1:${address.port}`;

  return {
    server,
    origin,
    authenticate,
    manager,
    clients,
    close: () => closeServer(server),
    url: `${origin}/api/market-stream?exchange=binance&symbol=BTCUSDT&interval=1m`,
  };
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  if (!predicate()) throw new Error("Timed out waiting for HTTP stream cleanup");
}

describe("market stream HTTP lifecycle", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map(closeServer));
  });

  async function create(options: Parameters<typeof startRoute>[0] = {}) {
    const route = await startRoute(options);
    servers.push(route.server);
    return route;
  }

  it("rejects cross-origin requests before authenticating", async () => {
    const route = await create();
    const response = await fetch(route.url, {
      headers: { origin: "https://attacker.example" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Cross-origin market stream rejected" });
    expect(route.authenticate).not.toHaveBeenCalled();
    expect(route.clients.getCount("user-1")).toBe(0);
  });

  it("requires an authenticated session", async () => {
    const authenticate = vi.fn(async () => { throw new Error("no session"); });
    const route = await create({ authenticate });
    const response = await fetch(route.url, {
      headers: { origin: route.origin },
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(route.clients.getCount("user-1")).toBe(0);
  });

  it("rejects unsupported query parameters before allocating a client slot", async () => {
    const route = await create();
    const response = await fetch(route.url.replace("exchange=binance", "exchange=okx").replace("interval=1m", "interval=8h"), {
      headers: { origin: route.origin },
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Unsupported market stream request" });
    expect(route.clients.getCount("user-1")).toBe(0);
  });

  it("enforces the per-user connection limit at the HTTP boundary", async () => {
    const clients = new MarketStreamClientRegistry(1);
    const held = clients.acquire("user-1");
    const route = await create({ clients });
    const response = await fetch(route.url, {
      headers: { origin: route.origin },
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "Market stream connection limit reached" });
    expect(clients.getCount("user-1")).toBe(1);
    held?.();
  });

  it("sets SSE headers and releases the provider subscription when the client disconnects", async () => {
    const unsubscribe = vi.fn();
    const manager: TestManager = {
      subscribe: vi.fn(async () => unsubscribe),
    };
    const route = await create({ manager });
    const controller = new AbortController();
    const response = await fetch(route.url, {
      headers: { origin: route.origin },
      signal: controller.signal,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(route.clients.getCount("user-1")).toBe(1);

    controller.abort();
    await waitFor(() => route.clients.getCount("user-1") === 0);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("unsubscribes if the provider resolves after the HTTP client has disconnected", async () => {
    let resolveSubscription!: (unsubscribe: () => void) => void;
    const subscription = new Promise<() => void>(resolve => { resolveSubscription = resolve; });
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => subscription);
    const manager: TestManager = { subscribe };
    const route = await create({ manager });
    const controller = new AbortController();
    const response = await fetch(route.url, {
      headers: { origin: route.origin },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    await waitFor(() => subscribe.mock.calls.length === 1);

    controller.abort();
    await waitFor(() => route.clients.getCount("user-1") === 0);
    resolveSubscription(unsubscribe);
    await waitFor(() => unsubscribe.mock.calls.length === 1);
  });

  it("returns a bounded SSE error and closes when the provider fails", async () => {
    const manager: TestManager = {
      subscribe: vi.fn(async () => { throw new Error("private provider details"); }),
    };
    const route = await create({ manager });
    const response = await fetch(route.url, {
      headers: { origin: route.origin },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toContain("event: stream-error");
    expect(body).toContain("Market data stream is temporarily unavailable");
    expect(body).not.toContain("private provider details");
    expect(route.clients.getCount("user-1")).toBe(0);
  });
});
