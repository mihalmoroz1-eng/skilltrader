import { describe, expect, it, vi } from "vitest";
import type { BybitSocketFactory } from "./BybitSpotWebSocketProvider";
import { BybitSpotWebSocketProvider } from "./BybitSpotWebSocketProvider";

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

const ack = { success: true, ret_msg: "subscribe", op: "subscribe" };
const update = {
  topic: "kline.1.BTCUSDT",
  ts: 1_700_000_000_500,
  data: [{
    start: 1_700_000_000_000,
    end: 1_700_000_059_999,
    interval: "1",
    open: "100.00", high: "102.00", low: "99.00", close: "101.00",
    volume: "12.5", turnover: "1262.5", confirm: true, timestamp: 1_700_000_000_450,
  }],
};

describe("Bybit Spot WebSocket provider", () => {
  it("subscribes to the public Spot kline topic and normalizes candle updates", async () => {
    const sockets: FakeSocket[] = [];
    const factory: BybitSocketFactory = url => {
      expect(url).toBe("wss://stream.bybit.com/v5/public/spot");
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const emit = vi.fn();
    const connected = new BybitSpotWebSocketProvider({ socketFactory: factory }).connect(
      { exchange: "bybit", symbol: "BTCUSDT", interval: "1m" }, 1, emit,
    );
    sockets[0].open();
    expect(JSON.parse(sockets[0].sent[0])).toEqual({
      op: "subscribe", args: ["kline.1.BTCUSDT"],
    });
    sockets[0].message(JSON.stringify(ack));
    const dispose = await connected;
    sockets[0].message(JSON.stringify(update));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "candle",
      sourceEventTime: 1_700_000_000_500,
      isFinal: true,
      candle: expect.objectContaining({ open: "100.00", close: "101.00", tradeCount: 0 }),
    }));
    dispose();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
  });

  it("sends a JSON heartbeat and reconnects with the subscription restored", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new BybitSpotWebSocketProvider({
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
      heartbeatIntervalMs: 20_000, heartbeatTimeoutMs: 5_000,
      reconnectBaseDelayMs: 10, reconnectMaxDelayMs: 20, random: () => 0,
    });
    const emit = vi.fn();
    const connected = provider.connect({ exchange: "bybit", symbol: "BTCUSDT", interval: "1m" }, 1, emit);
    sockets[0].open();
    sockets[0].message(JSON.stringify(ack));
    const dispose = await connected;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[0].sent).toContain(JSON.stringify({ op: "ping" }));
    sockets[0].message(JSON.stringify({ success: true, op: "ping", ret_msg: "pong" }).replace('"op":"ping"', '"op":"pong"'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sockets[0].close).not.toHaveBeenCalled();

    sockets[0].drop();
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    sockets[1].message(JSON.stringify(ack));
    expect(sockets[1].sent[0]).toBe(JSON.stringify({ op: "subscribe", args: ["kline.1.BTCUSDT"] }));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "status", status: "live", reason: "provider-ready",
    }));
    dispose();
    vi.useRealTimers();
  });

  it("times out when the socket opens but Bybit never acknowledges the subscription", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new BybitSpotWebSocketProvider({
      connectionTimeoutMs: 50,
      socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    });
    const connected = provider.connect({ exchange: "bybit", symbol: "BTCUSDT", interval: "1m" }, 1, vi.fn());
    const rejected = expect(connected).rejects.toThrow("connection or subscription timed out");
    sockets[0].open();
    await vi.advanceTimersByTimeAsync(50);
    await rejected;
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("rejects intervals that Bybit Spot does not publish", async () => {
    const provider = new BybitSpotWebSocketProvider({ socketFactory: () => new FakeSocket() });
    await expect(provider.connect({ exchange: "bybit", symbol: "BTCUSDT", interval: "3d" }, 1, vi.fn()))
      .rejects.toThrow("Unsupported Bybit Spot symbol or candle interval");
  });
});
