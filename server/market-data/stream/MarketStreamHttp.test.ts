import { describe, expect, it } from "vitest";
import { isSameOriginMarketStreamAllowed, parseMarketStreamRequest } from "./MarketStreamHttp";

describe("market stream HTTP request validation", () => {
  it("accepts only implemented Binance, OKX, Bybit and KuCoin symbols and intervals", () => {
    expect(parseMarketStreamRequest({ exchange: "binance", symbol: "BTCUSDT", interval: "1m" }))
      .toEqual({ exchange: "binance", symbol: "BTCUSDT", interval: "1m" });
    expect(parseMarketStreamRequest({ exchange: "okx", symbol: "BTCUSDT", interval: "1m" }))
      .toEqual({ exchange: "okx", symbol: "BTCUSDT", interval: "1m" });
    expect(parseMarketStreamRequest({ exchange: "bybit", symbol: "BTCUSDT", interval: "1m" }))
      .toEqual({ exchange: "bybit", symbol: "BTCUSDT", interval: "1m" });
    expect(parseMarketStreamRequest({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1m" }))
      .toEqual({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1m" });
    expect(parseMarketStreamRequest({ exchange: "kucoin", symbol: "BTCUSDT", interval: "5m" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "kucoin", symbol: "BTCUSDT", interval: "1M" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "bybit", symbol: "BTCUSDT", interval: "8h" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "bybit", symbol: "BTCUSDT", interval: "3d" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "okx", symbol: "BTCUSDT", interval: "8h" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "binance", symbol: "btc/usdt", interval: "1m" })).toBeNull();
    expect(parseMarketStreamRequest({ exchange: "binance", symbol: "BTCUSDT", interval: "bogus" })).toBeNull();
  });

  it("requires an exact HTTPS origin in production", () => {
    expect(isSameOriginMarketStreamAllowed({
      origin: "https://trade.example.com",
      requestHost: "trade.example.com",
      production: true,
    })).toBe(true);
    expect(isSameOriginMarketStreamAllowed({
      origin: "https://evil.example",
      requestHost: "trade.example.com",
      production: true,
    })).toBe(false);
    expect(isSameOriginMarketStreamAllowed({
      origin: "http://trade.example.com",
      requestHost: "trade.example.com",
      production: true,
    })).toBe(false);
  });

  it("accepts a missing Origin only with same-origin Fetch Metadata", () => {
    expect(isSameOriginMarketStreamAllowed({
      requestHost: "trade.example.com",
      fetchSite: "same-origin",
      production: true,
    })).toBe(true);
    expect(isSameOriginMarketStreamAllowed({
      requestHost: "trade.example.com",
      fetchSite: "same-site",
      production: true,
    })).toBe(false);
    expect(isSameOriginMarketStreamAllowed({
      requestHost: "trade.example.com",
      production: true,
    })).toBe(false);
  });

  it("allows local HTTP only in development", () => {
    expect(isSameOriginMarketStreamAllowed({
      origin: "http://localhost:3000",
      requestHost: "localhost:3000",
      production: false,
    })).toBe(true);
    expect(isSameOriginMarketStreamAllowed({
      origin: "http://localhost:3000",
      requestHost: "localhost:3000",
      production: true,
    })).toBe(false);
  });
});
