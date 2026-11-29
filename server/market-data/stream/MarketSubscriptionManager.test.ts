import { describe, expect, it, vi } from "vitest";
import type { MarketCandle } from "../core/MarketDataTypes";
import type {
  MarketStreamKey,
  MarketStreamPayload,
  MarketStreamProvider,
} from "./MarketStreamTypes";
import {
  MarketSubscriptionLimitError,
  MarketSubscriptionManager,
} from "./MarketSubscriptionManager";

const key: MarketStreamKey = {
  exchange: "binance",
  symbol: "BTCUSDT",
  interval: "1m",
};

const candle: MarketCandle = {
  openTime: 60_000,
  closeTime: 119_999,
  open: "100",
  high: "102",
  low: "99",
  close: "101",
  volume: "10",
  quoteVolume: "1010",
  tradeCount: 12,
};

function fakeProvider() {
  const connections: Array<{
    key: MarketStreamKey;
    generation: number;
    emit: (payload: MarketStreamPayload) => void;
    close: ReturnType<typeof vi.fn>;
  }> = [];

  const provider: MarketStreamProvider = {
    exchange: "binance",
    connect: vi.fn(async (streamKey, generation, emit) => {
      const connection = {
        key: streamKey,
        generation,
        emit,
        close: vi.fn(),
      };
      connections.push(connection);
      return connection.close;
    }),
  };

  return { provider, connections };
}

describe("MarketSubscriptionManager", () => {
  it("shares one upstream subscription between subscribers of the same key", async () => {
    const { provider, connections } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider);
    const first = vi.fn();
    const second = vi.fn();

    const unsubscribeFirst = await manager.subscribe(key, first);
    const unsubscribeSecond = await manager.subscribe(key, second);

    expect(provider.connect).toHaveBeenCalledTimes(1);
    expect(manager.activeKeyCount).toBe(1);
    expect(manager.getSubscriberCount(key)).toBe(2);

    connections[0].emit({ eventType: "candle", candle, isFinal: false, sourceEventTime: 120_000 });
    expect(first.mock.calls.filter(([event]) => event.eventType === "candle")).toHaveLength(1);
    expect(second.mock.calls.filter(([event]) => event.eventType === "candle")).toHaveLength(1);

    unsubscribeFirst();
    expect(connections[0].close).not.toHaveBeenCalled();
    unsubscribeSecond();
    await Promise.resolve();
    expect(connections[0].close).toHaveBeenCalledTimes(1);
    expect(manager.activeKeyCount).toBe(0);
  });

  it("emits canonical metadata and monotonically distinct connection generations", async () => {
    const { provider, connections } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider, { now: () => 1234 });
    const listener = vi.fn();

    const unsubscribe = await manager.subscribe(key, listener);
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      schemaVersion: 1,
      exchange: "binance",
      symbol: "BTCUSDT",
      interval: "1m",
      eventType: "status",
      status: "live",
      receivedAt: 1234,
      connectionGeneration: 1,
    }));

    connections[0].emit({ eventType: "heartbeat" });
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({
      eventType: "heartbeat",
      sourceEventTime: null,
      connectionGeneration: 1,
    }));

    unsubscribe();
    await Promise.resolve();

    const unsubscribeAgain = await manager.subscribe(key, listener);
    expect(connections[1].generation).toBe(2);
    unsubscribeAgain();
  });

  it("enforces global active-key and per-key subscriber limits", async () => {
    const { provider } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider, {
      maxActiveKeys: 1,
      maxSubscribersPerKey: 1,
    });

    const unsubscribe = await manager.subscribe(key, () => undefined);
    await expect(manager.subscribe(key, () => undefined)).rejects.toBeInstanceOf(MarketSubscriptionLimitError);
    await expect(manager.subscribe({ ...key, symbol: "ETHUSDT" }, () => undefined))
      .rejects.toBeInstanceOf(MarketSubscriptionLimitError);
    unsubscribe();
  });

  it("rejects malformed keys and keys routed to the wrong provider", async () => {
    const { provider } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider);

    await expect(manager.subscribe({ ...key, symbol: "btc/usdt" }, () => undefined)).rejects.toThrow(/symbol/);
    await expect(manager.subscribe({ ...key, exchange: "okx" }, () => undefined)).rejects.toThrow(/provider exchange/);
  });

  it("isolates listener failures and ignores events after the last subscriber leaves", async () => {
    const { provider, connections } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider);
    const broken = vi.fn(() => { throw new Error("consumer failed"); });
    const healthy = vi.fn();

    const unsubscribeBroken = await manager.subscribe(key, broken);
    const unsubscribeHealthy = await manager.subscribe(key, healthy);
    connections[0].emit({ eventType: "candle", candle, isFinal: true });
    expect(broken.mock.calls.filter(([event]) => event.eventType === "candle")).toHaveLength(1);
    expect(healthy.mock.calls.filter(([event]) => event.eventType === "candle")).toHaveLength(1);

    unsubscribeBroken();
    unsubscribeHealthy();
    connections[0].emit({ eventType: "candle", candle, isFinal: true });
    expect(healthy.mock.calls.filter(([event]) => event.eventType === "candle")).toHaveLength(1);
  });

  it("closes every active provider connection on shutdown", async () => {
    const { provider, connections } = fakeProvider();
    const manager = new MarketSubscriptionManager(provider);
    await manager.subscribe(key, () => undefined);
    await manager.subscribe({ ...key, symbol: "ETHUSDT" }, () => undefined);

    await manager.closeAll();
    expect(manager.activeKeyCount).toBe(0);
    expect(connections).toHaveLength(2);
    expect(connections.every(connection => connection.close.mock.calls.length === 1)).toBe(true);
  });

  it("removes a failed connection so a later subscription can retry", async () => {
    const connect = vi.fn()
      .mockRejectedValueOnce(new Error("provider unavailable"))
      .mockImplementation(async () => vi.fn());

    const provider: MarketStreamProvider = { exchange: "binance", connect };
    const manager = new MarketSubscriptionManager(provider);

    await expect(manager.subscribe(key, () => undefined)).rejects.toThrow(/unavailable/);
    expect(manager.activeKeyCount).toBe(0);

    const unsubscribe = await manager.subscribe(key, () => undefined);
    expect(connect).toHaveBeenCalledTimes(2);
    unsubscribe();
  });
});
