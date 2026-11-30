import { describe, expect, it } from "vitest";
import type { MarketCandle } from "../../market-data/core/MarketDataTypes";
import { donchianAtrStrategy } from "./DonchianAtrStrategy";

function series(closes: number[]): MarketCandle[] {
  const start = 1_700_000_000_000;
  return closes.map((close, index) => {
    const previous = index === 0 ? close : closes[index - 1];
    return {
      openTime: start + index * 60_000,
      closeTime: start + index * 60_000 + 59_999,
      open: String(previous),
      high: String(Math.max(close, previous) + 0.5),
      low: String(Math.min(close, previous) - 0.5),
      close: String(close),
      volume: "100",
      quoteVolume: String(close * 100),
      tradeCount: 10,
    };
  });
}

const config = {
  lookbackPeriod: 3,
  atrPeriod: 2,
  atrMultiplierBps: 20_000,
  minimumStopBps: 100,
  breakoutBufferBps: 10,
};

describe("Donchian + ATR strategy", () => {
  it("requires both channel and ATR warm-up plus the next-open boundary", () => {
    expect(donchianAtrStrategy.minimumHistory(config)).toBe(5);
  });

  it("confirms a breakout on close using only the prior Donchian range", () => {
    const candles = series([10, 10, 10, 10, 12]);
    const provider = donchianAtrStrategy.createSignalProvider(candles, config);
    expect(provider.signalAt(3)).toBeNull();
    expect(provider.signalAt(4)).toBe("LONG");
  });

  it("detects a downside channel break when shorts are evaluated", () => {
    const provider = donchianAtrStrategy.createSignalProvider(series([12, 12, 12, 12, 10]), config);
    expect(provider.signalAt(4)).toBe("SHORT");
  });

  it("uses Wilder ATR from the closed signal candle for the absolute stop distance", () => {
    const provider = donchianAtrStrategy.createSignalProvider(series([10, 10, 10, 10, 12]), config);
    const distance = provider.stopDistanceAt?.(4, 12);
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeGreaterThan(12 * config.minimumStopBps / 10_000);
  });

  it("does not let future candles change an earlier signal or stop distance", () => {
    const closes = [10, 10, 10, 10, 12, 13, 8, 8];
    const prefix = donchianAtrStrategy.createSignalProvider(series(closes.slice(0, 5)), config);
    const full = donchianAtrStrategy.createSignalProvider(series(closes), config);
    expect(full.signalAt(4)).toBe(prefix.signalAt(4));
    expect(full.stopDistanceAt?.(4, 12)).toBe(prefix.stopDistanceAt?.(4, 12));
  });

  it("rejects invalid strategy parameters", () => {
    expect(() => donchianAtrStrategy.minimumHistory({ ...config, atrPeriod: 1 })).toThrow(RangeError);
    expect(() => donchianAtrStrategy.minimumHistory({ ...config, atrMultiplierBps: 4_999 })).toThrow(RangeError);
  });
});
