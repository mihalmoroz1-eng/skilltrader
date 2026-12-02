import { describe, expect, it } from "vitest";
import { normalizeBybitKlines, BybitMarketDataNormalizationError } from "../core/BybitMarketDataNormalizer";

const row = ["1700000000000", "100.000000000000000001", "105", "99", "103", "12.5", "1287.5"];

describe("Bybit candle normalizer", () => {
  it("normalizes reverse-sorted Spot rows into ascending canonical candles", () => {
    const candles = normalizeBybitKlines([
      row,
      ["1699999940000", "99", "101", "98", "100", "3", "300"],
    ], "1m");
    expect(candles).toEqual([
      { openTime: 1_699_999_940_000, closeTime: 1_699_999_999_999, open: "99", high: "101",
        low: "98", close: "100", volume: "3", quoteVolume: "300", tradeCount: 0 },
      { openTime: 1_700_000_000_000, closeTime: 1_700_000_059_999, open: "100.000000000000000001",
        high: "105", low: "99", close: "103", volume: "12.5", quoteVolume: "1287.5", tradeCount: 0 },
    ]);
  });

  it("uses UTC calendar boundaries for monthly candles", () => {
    const candles = normalizeBybitKlines([["1706745600000", "100", "105", "99", "103", "12", "1200"]], "1M");
    expect(candles[0].closeTime).toBe(Date.UTC(2024, 2, 1) - 1);
  });

  it("rejects malformed rows and unsafe decimal values", () => {
    expect(() => normalizeBybitKlines([["1", "2"]], "1m")).toThrow(BybitMarketDataNormalizationError);
    expect(() => normalizeBybitKlines([[...row.slice(0, 1), "1e2", ...row.slice(2)]], "1m")).toThrow(/decimal field/);
  });
});
