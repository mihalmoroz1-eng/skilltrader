import { describe, expect, it, vi } from "vitest";
import type { KucoinSocketFactory } from "./KucoinSpotWebSocketProvider";
import { KucoinSpotWebSocketProvider } from "./KucoinSpotWebSocketProvider";

class FakeSocket {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  sent: string[] = [];
  close = vi.fn(() => this.onclose?.({ code: 1000, reason: "closed" }));
  send = vi.fn((data: string) => { this.sent.push(data); });
  open() { this.onopen?.(new Event("open")); }
  message(data: unknown) { this.onmessage?.({ data }); }
  drop() { this.onclose?.({ code: 1006, reason: "network" }); }
}

const tokenPayload = {
  code: "200000",
  data: {
    token: "public-token-test-value",
    instanceServers: [{
      endpoint: "wss://ws-api-spot.kucoin.com/",
      protocol: "websocket",
      encrypt: true,
      pingInterval: 1_000,
      pingTimeout: 1_000,
    }],
  },
};

const currentStart = Math.floor(Date.now() / 60_000) * 60;
const candleUpdate = {
  topic: "/market/candles:BTC-USDT_1min",
  type: "message",
  subject: "trade.candles.update",
  data: {
    symbol: "BTC-USDT",
    candles: [
      String(currentStart),
      "100.00",
      "101.00",
      "102.00",
      "99.00",
      "12.5",
      "1262.5",
    ],
    time: 1_729_842_192_785_164_800,
  },
};

async function flushPromises() {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

describe("KuCoin Spot WebSocket provider", () => {
  it("requests a public token, waits for welcome and subscription ack, and normalizes candle updates", async () => {
    const sockets: FakeSocket[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(tokenPayload), { status: 200 }),
    );
    const factory: KucoinSocketFactory = url => {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe("wss:");
      expect(parsed.hostname).toBe("ws-api-spot.kucoin.com");
      expect(parsed.searchParams.get("token")).toBe("public-token-test-value");
      expect(parsed.searchParams.get("connectId")).toBeTruthy();
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const provider = new KucoinSpotWebSocketProvider({ fetchImpl: fetchMock as typeof fetch, socketFactory: factory });
    const emit = vi.fn();
    const connected = provider.connect({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1m" }, 1, emit);
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.kucoin.com/api/v1/bullet-public");
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    expect(sockets).toHaveLength(1);

    sockets[0].open();
    sockets[0].message(JSON.stringify({ id: "connection-id", type: "welcome" }));
    const subscription = JSON.parse(sockets[0].sent[0]) as Record<string, unknown>;
    expect(subscription).toMatchObject({
      type: "subscribe",
      topic: "/market/candles:BTC-USDT_1min",
      privateChannel: false,
      response: true,
    });
    expect(typeof subscription.id).toBe("string");
    sockets[0].message(JSON.stringify({ id: subscription.id, type: "ack" }));
    const dispose = await connected;

    sockets[0].message(JSON.stringify(candleUpdate));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "candle",
      sourceEventTime: null,
      candle: expect.objectContaining({
        open: "100.00",
        close: "101.00",
        high: "102.00",
        low: "99.00",
        volume: "12.5",
        quoteVolume: "1262.5",
        tradeCount: 0,
      }),
    }));
    dispose();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
  });

  it("sends a per-session heartbeat and reconnects with a fresh public token", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(tokenPayload), { status: 200 }));
    const provider = new KucoinSpotWebSocketProvider({
      fetchImpl: fetchMock as typeof fetch,
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
      reconnectBaseDelayMs: 10,
      reconnectMaxDelayMs: 20,
      random: () => 0,
    });
    const emit = vi.fn();
    const connected = provider.connect({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1m" }, 1, emit);
    await flushPromises();
    sockets[0].open();
    sockets[0].message(JSON.stringify({ id: "welcome", type: "welcome" }));
    const subscription = JSON.parse(sockets[0].sent[0]) as { id: string };
    sockets[0].message(JSON.stringify({ id: subscription.id, type: "ack" }));
    const dispose = await connected;

    await vi.advanceTimersByTimeAsync(1_000);
    const ping = JSON.parse(sockets[0].sent.find(value => JSON.parse(value).type === "ping") as string);
    expect(ping.type).toBe("ping");
    sockets[0].message(JSON.stringify({ id: ping.id, type: "pong", timestamp: Date.now() }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sockets[0].close).not.toHaveBeenCalled();

    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(10);
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    sockets[1].message(JSON.stringify({ id: "welcome-2", type: "welcome" }));
    const resubscribe = JSON.parse(sockets[1].sent[0]) as { id: string };
    sockets[1].message(JSON.stringify({ id: resubscribe.id, type: "ack" }));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "status",
      status: "live",
      reason: "provider-ready",
    }));
    dispose();
    vi.useRealTimers();
  });

  it("rejects a socket which opens but never sends the KuCoin welcome", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new KucoinSpotWebSocketProvider({
      connectionTimeoutMs: 50,
      fetchImpl: vi.fn(async () => new Response(JSON.stringify(tokenPayload), { status: 200 })) as typeof fetch,
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    });
    const connected = provider.connect({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1m" }, 1, vi.fn());
    const rejected = expect(connected).rejects.toThrow("welcome or subscription acknowledgement timed out");
    await flushPromises();
    sockets[0].open();
    await vi.advanceTimersByTimeAsync(50);
    await rejected;
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("does not start unsupported Spot candle intervals", async () => {
    const provider = new KucoinSpotWebSocketProvider({ socketFactory: () => new FakeSocket() });
    await expect(provider.connect({ exchange: "kucoin", symbol: "BTCUSDT", interval: "5m" }, 1, vi.fn()))
      .rejects.toThrow("Unsupported KuCoin Spot symbol or candle interval");
    await expect(provider.connect({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1M" }, 1, vi.fn()))
      .rejects.toThrow("Unsupported KuCoin Spot symbol or candle interval");
  });
});
