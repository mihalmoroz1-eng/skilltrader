import { describe, expect, it } from "vitest";
import { normalizeKucoinKlines, KucoinMarketDataNormalizationError } from "../core/KucoinMarketDataNormalizer";

describe("KuCoin candle normalizer", () => {
  it("normalizes the documented row order and sorts candles ascending", () => {
    const candles = normalizeKucoinKlines([
      ["1700000060", "101", "102", "104", "100", "2", "204"],
      ["1700000000", "100", "101", "103", "99", "1.5", "150.5"],
    ], "1m");
    expect(candles).toEqual([
      { openTime: 1_700_000_000_000, closeTime: 1_700_000_059_999, open: "100", close: "101",
        high: "103", low: "99", volume: "1.5", quoteVolume: "150.5", tradeCount: 0 },
      { openTime: 1_700_000_060_000, closeTime: 1_700_000_119_999, open: "101", close: "102",
        high: "104", low: "100", volume: "2", quoteVolume: "204", tradeCount: 0 },
    ]);
  });

  it("uses UTC calendar boundaries for monthly candles", () => {
    const candles = normalizeKucoinKlines([["1706745600", "100", "103", "105", "99", "12", "1200"]], "1M");
    expect(candles[0].closeTime).toBe(Date.UTC(2024, 2, 1) - 1);
  });

  it("rejects malformed rows, timestamps and decimal values", () => {
    expect(() => normalizeKucoinKlines([["1", "2"]], "1m")).toThrow(KucoinMarketDataNormalizationError);
    expect(() => normalizeKucoinKlines([["1", "1e2", "2", "3", "1", "1", "1"]], "1m")).toThrow(/decimal field/);
    expect(() => normalizeKucoinKlines([["9007199254740992", "1", "2", "3", "1", "1", "1"]], "1m")).toThrow(/timestamp/);
  });
});
