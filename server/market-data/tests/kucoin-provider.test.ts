import { describe, expect, it, vi } from "vitest";
import { KucoinSpotProvider } from "../providers/KucoinSpotProvider";

describe("KuCoin Spot public provider", () => {
  it("calls the public candles endpoint and maps the documented OHLCV row", async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ code: "200000", data: [["1700000000", "100", "103", "105", "99", "12.5", "1287.5"]] }), { status: 200 }),
    );
    const provider = new KucoinSpotProvider(request as typeof fetch);
    const candles = await provider.fetchCandles("BTCUSDT", "15m", 1);
    expect(candles).toHaveLength(1);
    expect(candles[0]).toMatchObject({
      openTime: 1_700_000_000_000, open: "100", close: "103", high: "105", low: "99",
      volume: "12.5", quoteVolume: "1287.5", tradeCount: 0,
    });
    const [input, init] = request.mock.calls[0];
    const url = new URL(String(input));
    expect(url.origin).toBe("https://api.kucoin.com");
    expect(url.pathname).toBe("/api/v1/market/candles");
    expect(url.searchParams.get("symbol")).toBe("BTC-USDT");
    expect(url.searchParams.get("type")).toBe("15min");
    expect(url.searchParams.has("startAt")).toBe(true);
    expect(url.searchParams.has("endAt")).toBe(true);
    expect(init?.method).toBe("GET");
  });

  it("paginates longer history by time range and deduplicates boundary candles", async () => {
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    const firstPage = Array.from({ length: 500 }, (_, index) => {
      const seconds = String(Math.floor((now - (index + 1) * 60_000) / 1000));
      return [seconds, "100", "101", "102", "99", "1", "100"];
    });
    const boundary = String(Math.floor((now - 500 * 60_000) / 1000));
    const secondPage = [
      [boundary, "100", "101", "102", "99", "1", "100"],
      [String(Math.floor((now - 501 * 60_000) / 1000)), "99", "100", "101", "98", "2", "199"],
    ];
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "200000", data: firstPage }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "200000", data: secondPage }), { status: 200 }));
    const provider = new KucoinSpotProvider(request as typeof fetch);
    const candles = await provider.fetchCandles("BTCUSDT", "1m", 501);
    expect(request).toHaveBeenCalledTimes(2);
    expect(candles).toHaveLength(501);
    expect(candles[0].open).toBe("99");
    expect(candles[candles.length - 1].open).toBe("100");
    const firstUrl = new URL(String(request.mock.calls[0][0]));
    const secondUrl = new URL(String(request.mock.calls[1][0]));
    expect(Number(firstUrl.searchParams.get("startAt"))).toBeGreaterThan(Number(secondUrl.searchParams.get("startAt")));
    // Adjacent time windows intentionally share their boundary second; the provider deduplicates that candle.
    expect(Number(secondUrl.searchParams.get("endAt"))).toBe(Number(firstUrl.searchParams.get("startAt")));
  });

  it("rejects unsupported intervals before network access", async () => {
    const request = vi.fn(async () => new Response("{}", { status: 200 }));
    const provider = new KucoinSpotProvider(request as typeof fetch);
    await expect(provider.fetchCandles("BTCUSDT", "3d", 10)).rejects.toMatchObject({ kind: "invalid-request" });
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects malformed symbols and limits before network access", async () => {
    const request = vi.fn(async () => new Response("{}", { status: 200 }));
    const provider = new KucoinSpotProvider(request as typeof fetch);
    await expect(provider.fetchCandles("BTC/USDT", "1m", 10)).rejects.toMatchObject({ kind: "invalid-request" });
    await expect(provider.fetchCandles("BTCUSDT", "1m", 1001)).rejects.toMatchObject({ kind: "invalid-request" });
    expect(request).not.toHaveBeenCalled();
  });

  it("maps KuCoin API rate-limit responses", async () => {
    const provider = new KucoinSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ code: "429000", msg: "Too many requests" }), { status: 200 })) as typeof fetch,
    );
    await expect(provider.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "rate-limit" });
  });

  it("rejects malformed response envelopes and candle rows", async () => {
    const badEnvelope = new KucoinSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ code: "200000", data: {} }), { status: 200 })) as typeof fetch,
    );
    await expect(badEnvelope.fetchCandles("BTCUSDT", "1m", 1)).rejects.toMatchObject({ kind: "invalid-json" });
    const badRow = new KucoinSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ code: "200000", data: [["1", "2"]] }), { status: 200 })) as typeof fetch,
    );
    await expect(badRow.fetchCandles("BTCUSDT", "1m", 1)).rejects.toMatchObject({ kind: "invalid-json" });
  });
});
