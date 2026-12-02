import { describe, expect, it, vi } from "vitest";
import type { OkxSocketFactory } from "./OkxSpotWebSocketProvider";
import { OkxSpotWebSocketProvider } from "./OkxSpotWebSocketProvider";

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

const ack = { event: "subscribe", arg: { channel: "candle1m", instId: "BTC-USDT" } };
const update = { arg: { channel: "candle1m", instId: "BTC-USDT" }, data: [
  ["1700000000000", "100", "105", "99", "103", "12.5", "12.5", "1287.5", "1"],
] };

describe("OKX Spot WebSocket provider", () => {
  it("subscribes to public business candles and normalizes confirmed candles", async () => {
    const sockets: FakeSocket[] = [];
    const factory: OkxSocketFactory = url => {
      expect(url).toBe("wss://ws.okx.com/ws/v5/business");
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const emit = vi.fn();
    const connected = new OkxSpotWebSocketProvider({ socketFactory: factory }).connect(
      { exchange: "okx", symbol: "BTCUSDT", interval: "1m" }, 1, emit,
    );
    sockets[0].open();
    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      op: "subscribe", args: [{ channel: "candle1m", instId: "BTC-USDT" }],
    });
    sockets[0].message(JSON.stringify(ack));
    const dispose = await connected;
    sockets[0].message(JSON.stringify(update));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "candle", sourceEventTime: null, isFinal: true,
      candle: expect.objectContaining({ open: "100", close: "103", tradeCount: 0 }),
    }));
    dispose();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
  });

  it("sends protocol heartbeat and reconnects after a dropped connection", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new OkxSpotWebSocketProvider({
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
      heartbeatIntervalMs: 20_000, heartbeatTimeoutMs: 5_000,
      reconnectBaseDelayMs: 10, reconnectMaxDelayMs: 20, random: () => 0,
    });
    const emit = vi.fn();
    const connected = provider.connect({ exchange: "okx", symbol: "BTCUSDT", interval: "1m" }, 1, emit);
    sockets[0].open();
    sockets[0].message(JSON.stringify(ack));
    const dispose = await connected;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[0].sent).toContain("ping");
    sockets[0].message("pong");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sockets[0].close).not.toHaveBeenCalled();
    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    sockets[1].message(JSON.stringify(ack));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "status", status: "live" }));
    dispose();
    vi.useRealTimers();
  });

  it("times out when the socket opens but OKX never acknowledges the subscription", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new OkxSpotWebSocketProvider({
      connectionTimeoutMs: 50,
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    });
    const connected = provider.connect({ exchange: "okx", symbol: "BTCUSDT", interval: "1m" }, 1, vi.fn());
    const rejected = expect(connected).rejects.toThrow("OKX WebSocket connection timed out");
    sockets[0].open();
    await vi.advanceTimersByTimeAsync(50);
    await rejected;
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("rejects symbols and intervals that cannot map to an OKX Spot subscription", async () => {
    const provider = new OkxSpotWebSocketProvider({ socketFactory: () => new FakeSocket() });
    await expect(provider.connect({ exchange: "okx", symbol: "BTCXYZ", interval: "1m" }, 1, vi.fn()))
      .rejects.toThrow("Unsupported OKX Spot symbol or interval");
    await expect(provider.connect({ exchange: "okx", symbol: "BTCUSDT", interval: "8h" }, 1, vi.fn()))
      .rejects.toThrow("Unsupported OKX Spot symbol or interval");
  });
});
