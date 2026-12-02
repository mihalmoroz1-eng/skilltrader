import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../../_core/context";
import { appRouter } from "../../routers";

type AuthenticatedUser = NonNullable<TrpcContext["user"]>;

function createCaller(openId: string | null) {
  const now = new Date();
  const user: AuthenticatedUser | null = openId ? {
    id: 1,
    openId,
    email: "market-data-test@example.com",
    name: "Market Data Test",
    loginMethod: "test",
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
  } : null;

  const ctx: TrpcContext = {
    user,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return appRouter.createCaller(ctx);
}

const candleRow = [
  1_700_000_000_000,
  "100.000000000000000001",
  "105",
  "99",
  "103",
  "12.5",
  1_700_000_059_999,
  "1287.5",
  42,
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("protected market data tRPC query", () => {
  it("fetches public candles once and serves subsequent calls from the shared cache", async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify([candleRow]), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", request);

    const caller = createCaller("market-data-cache-user");
    const first = await caller.marketData.candles({ symbol: " tSTusdt ", interval: "1m", limit: 1 });
    const second = await caller.marketData.candles({ symbol: "TSTUSDT", interval: "1m", limit: 1 });

    expect(first.source).toBe("binance-spot");
    expect(first.freshness).toBe("live");
    expect(first.candles[0].open).toBe("100.000000000000000001");
    expect(second.freshness).toBe("cached");
    expect(request).toHaveBeenCalledTimes(1);
  });


  it("fetches public OKX candles when the exchange is selected", async () => {
    const okxRow = ["1700000000000", "100", "105", "99", "103", "12.5", "12.5", "1287.5", "1"];
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ code: "0", msg: "", data: [okxRow] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-okx-user").marketData.candles({
      symbol: "BTCUSDT", interval: "1m", limit: 1, exchange: "okx",
    });
    expect(result.source).toBe("okx-spot");
    expect(result.candles[0].open).toBe("100");
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain("instId=BTC-USDT");
  });


  it("runs technical analysis on the selected OKX public source", async () => {
    const base = 1_700_000_000_000;
    const rows = Array.from({ length: 96 }, (_, index) => {
      const openTime = base + index * 900_000;
      const close = String(100 + index / 10);
      return [String(openTime), "100", "120", "99", close, "1", "1", "100", "1"];
    });
    const request = vi.fn(async () => new Response(JSON.stringify({ code: "0", msg: "", data: rows }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-okx-analysis-user").marketData.analysis({
      symbol: "BTCUSDT", interval: "15m", limit: 96, exchange: "okx",
    });
    expect(result.source).toBe("okx-spot");
    expect(result.candles).toHaveLength(96);
    expect(request).toHaveBeenCalledTimes(1);
  });


  it("fetches public Bybit Spot candles when the exchange is selected", async () => {
    const bybitRows = [["1700000000000", "100", "105", "99", "103", "12.5", "1287.5"]];
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      retCode: 0, retMsg: "OK", result: { category: "spot", symbol: "BTCUSDT", list: bybitRows },
    }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-bybit-user").marketData.candles({
      symbol: "BTCUSDT", interval: "1m", limit: 1, exchange: "bybit",
    });
    expect(result.source).toBe("bybit-spot");
    expect(result.candles[0].quoteVolume).toBe("1287.5");
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain("category=spot");
    expect(String(request.mock.calls[0][0])).toContain("interval=1");
  });

  it("runs technical analysis on the selected Bybit Spot source", async () => {
    const base = 1_700_000_000_000;
    const rows = Array.from({ length: 96 }, (_, index) => [
      String(base + index * 900_000), "100", "120", "99", String(100 + index / 10), "1", "100",
    ]);
    const request = vi.fn(async () => new Response(JSON.stringify({
      retCode: 0, retMsg: "OK", result: { category: "spot", symbol: "BTCUSDT", list: rows.reverse() },
    }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-bybit-analysis-user").marketData.analysis({
      symbol: "BTCUSDT", interval: "15m", limit: 96, exchange: "bybit",
    });
    expect(result.source).toBe("bybit-spot");
    expect(result.candles).toHaveLength(96);
    expect(request).toHaveBeenCalledTimes(1);
  });


  it("fetches public KuCoin Spot candles when the exchange is selected", async () => {
    const kucoinRows = [["1700000000", "100", "103", "105", "99", "12.5", "1287.5"]];
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      code: "200000", data: kucoinRows,
    }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-kucoin-user").marketData.candles({
      symbol: "BTCUSDT", interval: "1m", limit: 1, exchange: "kucoin",
    });
    expect(result.source).toBe("kucoin-spot");
    expect(result.candles[0].quoteVolume).toBe("1287.5");
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0][0])).toContain("symbol=BTC-USDT");
    expect(String(request.mock.calls[0][0])).toContain("type=1min");
  });

  it("runs technical analysis on the selected KuCoin public source", async () => {
    const base = Math.floor(Date.now() / 1000) - 96 * 900;
    const rows = Array.from({ length: 96 }, (_, index) => {
      const open = String(100 + index / 10);
      return [String(base + index * 900), open, open, String(Number(open) + 1), String(Number(open) - 1), "1", "100"];
    }).reverse();
    const request = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      code: "200000", data: rows,
    }), { status: 200 }));
    vi.stubGlobal("fetch", request);
    const result = await createCaller("market-data-kucoin-analysis-user").marketData.analysis({
      symbol: "BTCUSDT", interval: "15m", limit: 96, exchange: "kucoin",
    });
    expect(result.source).toBe("kucoin-spot");
    expect(result.candles).toHaveLength(96);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("requires an authenticated user", async () => {
    await expect(createCaller(null).marketData.candles({ symbol: "TST2USDT", interval: "1m", limit: 1 }))
      .rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects invalid input before calling the exchange", async () => {
    const request = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", request);

    await expect(createCaller("market-data-invalid-user").marketData.candles({
      symbol: "BTC/USDT",
      interval: "1m",
      limit: 1,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(request).not.toHaveBeenCalled();
  });

  it("maps the exchange rate limit to a safe tRPC error", async () => {
    const request = vi.fn(async () => new Response("", { status: 429 }));
    vi.stubGlobal("fetch", request);

    await expect(createCaller("market-data-rate-limit-user").marketData.candles({
      symbol: "LIMITUSDT",
      interval: "1m",
      limit: 1,
    })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: "Биржа ограничила частоту запросов. Повторите позже.",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
