import { describe, expect, it, vi } from "vitest";
import type { BinanceSocketFactory } from "./BinanceSpotWebSocketProvider";
import { BinanceSpotWebSocketProvider, nextOpenTime } from "./BinanceSpotWebSocketProvider";

class FakeSocket {
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  close = vi.fn(() => {
    this.onclose?.({ code: 1000, reason: "closed" });
  });

  open() { this.onopen?.(new Event("open")); }
  message(data: unknown) { this.onmessage?.({ data }); }
  drop() { this.onclose?.({ code: 1006, reason: "network" }); }
}

const key = { exchange: "binance" as const, symbol: "BTCUSDT", interval: "1m" as const };

function binanceKline(overrides: Record<string, unknown> = {}) {
  return {
    e: "kline",
    E: 1_700_000_000_500,
    s: "BTCUSDT",
    k: {
      t: 1_700_000_000_000,
      T: 1_700_000_059_999,
      s: "BTCUSDT",
      i: "1m",
      o: "100.00",
      h: "102.00",
      l: "99.00",
      c: "101.00",
      v: "12.5",
      n: 17,
      x: false,
      q: "1262.5",
      ...overrides,
    },
  };
}

describe("Binance Spot WebSocket provider", () => {
  it("calculates monthly candle boundaries using the first UTC day", () => {
    expect(nextOpenTime(Date.UTC(2026, 0, 1), "1M")).toBe(Date.UTC(2026, 1, 1));
    expect(nextOpenTime(Date.UTC(2026, 11, 1), "1M")).toBe(Date.UTC(2027, 0, 1));
    expect(nextOpenTime(Date.UTC(2026, 0, 1), "3M")).toBe(Date.UTC(2026, 3, 1));
  });

  it("opens the public kline stream and normalizes candle events", async () => {
    const sockets: FakeSocket[] = [];
    const factory: BinanceSocketFactory = url => {
      expect(url).toBe("wss://stream.binance.com:9443/ws/btcusdt@kline_1m");
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    };
    const provider = new BinanceSpotWebSocketProvider({ socketFactory: factory });
    const emit = vi.fn();
    const connected = provider.connect(key, 1, emit);
    sockets[0].open();
    const dispose = await connected;

    sockets[0].message(JSON.stringify(binanceKline()));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "candle",
      sourceEventTime: 1_700_000_000_500,
      isFinal: false,
      candle: expect.objectContaining({ open: "100.00", close: "101.00", tradeCount: 17 }),
    }));

    dispose();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
  });

  it("reports a gap when an expected candle is missing", async () => {
    const sockets: FakeSocket[] = [];
    const provider = new BinanceSpotWebSocketProvider({
      socketFactory: url => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    const emit = vi.fn();
    const connected = provider.connect(key, 1, emit);
    sockets[0].open();
    const dispose = await connected;

    sockets[0].message(JSON.stringify(binanceKline()));
    sockets[0].message(JSON.stringify(binanceKline({
      t: 1_700_000_120_000,
      T: 1_700_000_179_999,
    })));

    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "gap",
      reason: "missing-candle",
      expected: 1_700_000_060_000,
      received: 1_700_000_120_000,
    }));
    dispose();
  });

  it("reconnects after a dropped established connection and reports status", async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const provider = new BinanceSpotWebSocketProvider({
      socketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      reconnectBaseDelayMs: 10,
      reconnectMaxDelayMs: 20,
      random: () => 0,
    });
    const emit = vi.fn();
    const connected = provider.connect(key, 1, emit);
    sockets[0].open();
    const dispose = await connected;

    sockets[0].drop();
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "status",
      status: "reconnecting",
    }));

    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      eventType: "status",
      status: "live",
      reason: "provider-ready",
    }));

    // A quick second drop must continue the backoff instead of resetting it on open.
    sockets[1].drop();
    await vi.advanceTimersByTimeAsync(9);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);

    dispose();
    vi.useRealTimers();
  });

  it("rejects malformed or mismatched stream messages without emitting candles", async () => {
    const sockets: FakeSocket[] = [];
    const provider = new BinanceSpotWebSocketProvider({
      socketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    const emit = vi.fn();
    const connected = provider.connect(key, 1, emit);
    sockets[0].open();
    const dispose = await connected;

    sockets[0].message("{not-json");
    sockets[0].message(JSON.stringify(binanceKline({ s: "ETHUSDT" })));
    expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ eventType: "candle" }));
    dispose();
  });
});
