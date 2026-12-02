import { describe, expect, it } from "vitest";
import { isMarketDataStale, marketFreshnessThreshold } from "./marketFreshness";

describe("market stream freshness", () => {
  it("uses a conservative minimum threshold for short intervals", () => {
    expect(marketFreshnessThreshold("1m")).toBe(5 * 60_000);
    expect(marketFreshnessThreshold("15m")).toBe(75 * 60_000);
  });

  it("caps long interval thresholds to one day", () => {
    expect(marketFreshnessThreshold("1d")).toBe(24 * 60 * 60_000);
    expect(marketFreshnessThreshold("1M")).toBe(24 * 60 * 60_000);
  });

  it("does not call an absent first candle stale", () => {
    expect(isMarketDataStale(null, 10_000_000, "1m")).toBe(false);
  });

  it("marks market data stale only after the market-event age threshold", () => {
    const lastEventAt = 1_000_000;
    expect(isMarketDataStale(lastEventAt, lastEventAt + 5 * 60_000, "1m")).toBe(false);
    expect(isMarketDataStale(lastEventAt, lastEventAt + 5 * 60_000 + 1, "1m")).toBe(true);
  });

  it("does not refresh market freshness from transport-only activity", () => {
    const lastCandleAt = 2_000_000;
    const transportHeartbeatAt = lastCandleAt + 10 * 60_000;
    expect(isMarketDataStale(lastCandleAt, transportHeartbeatAt, "1m")).toBe(true);
  });
});
