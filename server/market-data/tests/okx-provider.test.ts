import { describe, expect, it, vi } from "vitest";
import { OkxSpotProvider, toOkxSpotInstrumentId } from "../providers/OkxSpotProvider";

const okxRow = ["1700000000000", "100", "105", "99", "103", "12.5", "12.5", "1287.5", "1"];

describe("OKX Spot public provider", () => {
  it("calls the public candles endpoint and normalizes the response", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ code: "0", msg: "", data: [okxRow] }), { status: 200 }),
    );
    const provider = new OkxSpotProvider(fetchMock as typeof fetch);
    const candles = await provider.fetchCandles("BTCUSDT", "1m", 100);
    expect(candles[0].open).toBe("100");
    expect(candles[0].tradeCount).toBe(0);
    const [input, init] = fetchMock.mock.calls[0];
    const url = new URL(String(input));
    expect(url.origin).toBe("https://www.okx.com");
    expect(url.pathname).toBe("/api/v5/market/candles");
    expect(url.searchParams.get("instId")).toBe("BTC-USDT");
    expect(url.searchParams.get("bar")).toBe("1m");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ Accept: "application/json" });
  });

  it("maps supported quote assets and rejects unsupported symbols", () => {
    expect(toOkxSpotInstrumentId("ETHUSDC")).toBe("ETH-USDC");
    expect(toOkxSpotInstrumentId("BTCUSDT")).toBe("BTC-USDT");
    expect(toOkxSpotInstrumentId("BTCXYZ")).toBeNull();
  });

  it("rejects unsupported intervals before network access", async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ code: "0", data: [okxRow] }), { status: 200 }));
    const provider = new OkxSpotProvider(request as typeof fetch);
    await expect(provider.fetchCandles("BTCUSDT", "8h", 10)).rejects.toMatchObject({ kind: "invalid-request" });
    expect(request).not.toHaveBeenCalled();
  });


  it("paginates requests above the OKX 300-candle page limit", async () => {
    const base = 1_700_000_000_000;
    const makeRow = (timestamp: number) => [String(timestamp), "100", "105", "99", "103", "1", "1", "100", "1"];
    const firstPage = Array.from({ length: 300 }, (_, index) => makeRow(base - index * 60_000));
    const secondPage = Array.from({ length: 50 }, (_, index) => makeRow(base - (300 + index) * 60_000));
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "0", data: firstPage }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "0", data: secondPage }), { status: 200 }));
    const provider = new OkxSpotProvider(request as typeof fetch);
    const candles = await provider.fetchCandles("BTCUSDT", "1m", 350);
    expect(candles).toHaveLength(350);
    expect(candles[0].openTime).toBe(base - 349 * 60_000);
    expect(candles[349].openTime).toBe(base);
    expect(request).toHaveBeenCalledTimes(2);
    const secondUrl = new URL(String(request.mock.calls[1][0]));
    expect(secondUrl.searchParams.get("limit")).toBe("50");
    expect(secondUrl.searchParams.get("after")).toBe(String(base - 299 * 60_000));
  });

  it("maps OKX rate limit response codes", async () => {
    const provider = new OkxSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ code: "50011", msg: "rate limit", data: [] }), { status: 200 })) as typeof fetch,
    );
    await expect(provider.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "rate-limit" });
  });

  it("rejects invalid response envelopes", async () => {
    const provider = new OkxSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ code: "0", data: {} }), { status: 200 })) as typeof fetch,
    );
    await expect(provider.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "invalid-json" });
  });
});
