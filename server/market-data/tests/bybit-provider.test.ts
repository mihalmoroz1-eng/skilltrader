import { describe, expect, it, vi } from "vitest";
import { BybitSpotProvider } from "../providers/BybitSpotProvider";

const bybitRow = ["1700000000000", "100", "105", "99", "103", "12.5", "1287.5"];

describe("Bybit Spot public provider", () => {
  it("calls the public V5 Spot kline endpoint and normalizes its response", async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ retCode: 0, retMsg: "OK", result: { category: "spot", symbol: "BTCUSDT", list: [bybitRow] } }), { status: 200 }),
    );
    const provider = new BybitSpotProvider(request as typeof fetch);
    const candles = await provider.fetchCandles("BTCUSDT", "15m", 100);
    expect(candles[0].open).toBe("100");
    expect(candles[0].quoteVolume).toBe("1287.5");
    expect(candles[0].tradeCount).toBe(0);
    const [input, init] = request.mock.calls[0];
    const url = new URL(String(input));
    expect(url.origin).toBe("https://api.bybit.com");
    expect(url.pathname).toBe("/v5/market/kline");
    expect(url.searchParams.get("category")).toBe("spot");
    expect(url.searchParams.get("symbol")).toBe("BTCUSDT");
    expect(url.searchParams.get("interval")).toBe("15");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({ Accept: "application/json" });
  });

  it("rejects unsupported intervals before network access", async () => {
    const request = vi.fn(async () => new Response("{}", { status: 200 }));
    const provider = new BybitSpotProvider(request as typeof fetch);
    await expect(provider.fetchCandles("BTCUSDT", "8h", 10)).rejects.toMatchObject({ kind: "invalid-request" });
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects a limit above the documented maximum", async () => {
    const request = vi.fn(async () => new Response("{}", { status: 200 }));
    const provider = new BybitSpotProvider(request as typeof fetch);
    await expect(provider.fetchCandles("BTCUSDT", "1m", 1001)).rejects.toMatchObject({ kind: "invalid-request" });
    expect(request).not.toHaveBeenCalled();
  });

  it("maps Bybit API rate-limit codes", async () => {
    const provider = new BybitSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ retCode: 10006, retMsg: "Too many visits", result: { list: [] } }), { status: 200 })) as typeof fetch,
    );
    await expect(provider.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "rate-limit" });
  });

  it("rejects malformed response envelopes and rows", async () => {
    const invalidEnvelope = new BybitSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ retCode: 0, result: { list: {} } }), { status: 200 })) as typeof fetch,
    );
    await expect(invalidEnvelope.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "invalid-json" });
    const invalidRow = new BybitSpotProvider(
      vi.fn(async () => new Response(JSON.stringify({ retCode: 0, result: { list: [["1", "2"]] } }), { status: 200 })) as typeof fetch,
    );
    await expect(invalidRow.fetchCandles("BTCUSDT", "1m", 10)).rejects.toMatchObject({ kind: "invalid-json" });
  });
});
