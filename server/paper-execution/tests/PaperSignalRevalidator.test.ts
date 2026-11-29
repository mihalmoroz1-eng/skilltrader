import { describe, expect, it, vi } from "vitest";
import type { MarketDataSnapshot, MarketInterval } from "../../market-data/core/MarketDataTypes";
import type { PaperSignalRecord } from "./PaperExecutionEngine";
import {
  PublicSpotPaperSignalRevalidator,
  PAPER_SIGNAL_MARKET_DATA_SOURCES,
  type PaperSignalMarketDataSource,
} from "../core/PaperSignalRevalidator";

const now = Date.UTC(2027, 0, 15, 12);
const intervalMs: Record<string, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
};

function buildTrendSnapshot(
  interval: MarketInterval,
  direction: "up" | "down" = "up",
  includeIncomplete = false,
  source: PaperSignalMarketDataSource = "binance-spot",
): MarketDataSnapshot {
  const duration = intervalMs[interval];
  if (!duration) throw new Error(`Unsupported test interval: ${interval}`);
  const count = 120;
  const candles = Array.from({ length: count }, (_, index) => {
    const trend = direction === "up"
      ? 100 + 0.02 * index + 0.00005 * index * index + 0.15 * Math.sin(index * 0.7 + 2.2)
      : 100 - 0.02 * index - 0.00005 * index * index + 0.15 * Math.sin(index * 0.7 + 5.4);
    const previous = index === 0 ? trend - (direction === "up" ? 0.02 : -0.02) :
      (direction === "up"
        ? 100 + 0.02 * (index - 1) + 0.00005 * (index - 1) * (index - 1) + 0.15 * Math.sin((index - 1) * 0.7 + 2.2)
        : 100 - 0.02 * (index - 1) - 0.00005 * (index - 1) * (index - 1) + 0.15 * Math.sin((index - 1) * 0.7 + 5.4));
    const openTime = now - count * duration + index * duration;
    const high = Math.max(previous, trend) + 0.15;
    const low = Math.min(previous, trend) - 0.15;
    return {
      openTime,
      closeTime: openTime + duration - 1,
      open: previous.toFixed(8),
      high: high.toFixed(8),
      low: low.toFixed(8),
      close: trend.toFixed(8),
      volume: "100",
      quoteVolume: (Number(trend) * 100).toFixed(8),
      tradeCount: 100,
    };
  });

  if (includeIncomplete) {
    const last = candles.at(-1)!;
    candles.push({
      ...last,
      openTime: now,
      closeTime: now + duration - 1,
      open: last.close,
      high: (Number(last.close) + 0.1).toFixed(8),
      low: (Number(last.close) - 0.1).toFixed(8),
      close: (Number(last.close) + 0.02).toFixed(8),
    });
  }

  return {
    symbol: "BTCUSDT",
    interval,
    source,
    fetchedAt: now - 100,
    freshness: "live",
    candles,
  };
}

function createSignal(overrides: Partial<PaperSignalRecord> = {}): PaperSignalRecord {
  return {
    userOpenId: "owner",
    signalId: "a".repeat(24),
    marketRunId: "market-run-1",
    validationDigest: "b".repeat(64),
    marketEvidenceDigest: "c".repeat(64),
    marketDataSource: "binance-spot",
    symbol: "BTCUSDT",
    interval: "15m",
    direction: "LONG",
    thesisCodes: [
      "close_above_ema20",
      "ema20_above_ema50",
      "macd_histogram_positive",
      "trend_structure_up",
    ],
    createdAt: now - 60_000,
    expiresAt: now + 240_000,
    status: "pending",
    ...overrides,
  };
}

function makeHarness(
  snapshots: Record<string, MarketDataSnapshot>,
) {
  const getCandles = vi.fn(async (source: PaperSignalMarketDataSource, _symbol: string, interval: string) => {
    const snapshot = snapshots[interval];
    if (!snapshot) throw new Error(`No test snapshot for ${interval}`);
    if (snapshot.source !== source) throw new Error(`Unexpected source ${source} for ${interval}`);
    return snapshot;
  });
  const revalidator = new PublicSpotPaperSignalRevalidator(
    { getCandles },
    () => now,
  );
  return { revalidator, getCandles };
}

describe("PublicSpotPaperSignalRevalidator", () => {
  it("accepts a still-valid primary thesis with aligned higher timeframes", async () => {
    const h = makeHarness({
      "15m": buildTrendSnapshot("15m"),
      "1h": buildTrendSnapshot("1h"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("valid");
    expect(result.reasonCode).toBe("multi_timeframe_aligned");
    expect(result.primaryDirection).toBe("LONG");
    expect(result.confirmationIntervals).toEqual(["1h", "4h"]);
    expect(result.multiTimeframe?.status).toBe("aligned");
    expect(result.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(h.getCandles).toHaveBeenCalledTimes(3);
  });

  it("uses the last closed candle when an exchange also returns a forming candle", async () => {
    const h = makeHarness({
      "15m": buildTrendSnapshot("15m", "up", true),
      "1h": buildTrendSnapshot("1h", "up", true),
      "4h": buildTrendSnapshot("4h", "up", true),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("valid");
    expect(result.reasonCode).toBe("multi_timeframe_aligned");
  });

  it("rejects a candidate when the primary timeframe has changed direction", async () => {
    const h = makeHarness({
      "15m": buildTrendSnapshot("15m", "down"),
      "1h": buildTrendSnapshot("1h"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("rejected");
    expect(result.reasonCode).toBe("primary_thesis_changed");
    expect(result.primaryDirection).toBe("SHORT");
    expect(h.getCandles).toHaveBeenCalledTimes(1);
  });

  it("rejects a candidate when the primary timeframe is blocked by deterministic risk rules", async () => {
    const base = buildTrendSnapshot("15m");
    const snapshot = {
      ...base,
      candles: base.candles.map((candle, index) => ({
        ...candle,
        open: (100 + index * 0.5).toFixed(8),
        high: (100 + index * 0.5 + 0.2).toFixed(8),
        low: (100 + index * 0.5 - 0.2).toFixed(8),
        close: (100 + index * 0.5 + 0.1).toFixed(8),
      })),
    };
    const h = makeHarness({
      "15m": snapshot,
      "1h": buildTrendSnapshot("1h"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("rejected");
    expect(result.reasonCode).toBe("risk_gate_blocked");
  });

  it("fails closed when the primary public data is stale", async () => {
    const primary = {
      ...buildTrendSnapshot("15m"),
      fetchedAt: now - 30_001,
    };
    const h = makeHarness({
      "15m": primary,
      "1h": buildTrendSnapshot("1h"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("inconclusive");
    expect(result.reasonCode).toBe("primary_data_untrusted");
    expect(h.getCandles).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the primary snapshot contains a candle gap", async () => {
    const base = buildTrendSnapshot("15m");
    const broken = {
      ...base,
      candles: base.candles.filter((_, index) => index !== 60),
    };
    const h = makeHarness({
      "15m": broken,
      "1h": buildTrendSnapshot("1h"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("inconclusive");
    expect(result.reasonCode).toBe("primary_data_untrusted");
  });

  it("rejects an otherwise valid candidate when a higher timeframe opposes it", async () => {
    const h = makeHarness({
      "15m": buildTrendSnapshot("15m"),
      "1h": buildTrendSnapshot("1h", "down"),
      "4h": buildTrendSnapshot("4h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("rejected");
    expect(result.reasonCode).toBe("multi_timeframe_conflict");
    expect(result.multiTimeframe?.status).toBe("conflict");
  });

  it("returns inconclusive when a required higher timeframe is unavailable", async () => {
    const h = makeHarness({
      "15m": buildTrendSnapshot("15m"),
      "1h": buildTrendSnapshot("1h"),
    });

    const result = await h.revalidator.revalidate(createSignal());

    expect(result.status).toBe("inconclusive");
    expect(result.reasonCode).toBe("market_data_unavailable");
  });

  it.each(PAPER_SIGNAL_MARKET_DATA_SOURCES)(
    "revalidates matching public Spot data from %s",
    async source => {
      const typedSource = source as PaperSignalMarketDataSource;
      const h = makeHarness({
        "15m": buildTrendSnapshot("15m", "up", false, typedSource),
        "1h": buildTrendSnapshot("1h", "up", false, typedSource),
        "4h": buildTrendSnapshot("4h", "up", false, typedSource),
      });

      const result = await h.revalidator.revalidate(createSignal({ marketDataSource: typedSource }));

      expect(result.status).toBe("valid");
      expect(h.getCandles).toHaveBeenCalledTimes(3);
      expect(h.getCandles.mock.calls.every(call => call[0] === typedSource)).toBe(true);
    },
  );

  it("rejects unknown sources and intervals before fetching data", async () => {
    const h = makeHarness({});
    const wrongSource = await h.revalidator.revalidate(createSignal({ marketDataSource: "kraken-spot" }));
    const wrongInterval = await h.revalidator.revalidate(createSignal({ interval: "invalid" }));

    expect(wrongSource.reasonCode).toBe("unsupported_market_source");
    expect(wrongInterval.reasonCode).toBe("unsupported_interval");
    expect(h.getCandles).not.toHaveBeenCalled();
  });

  it("does not mistake transient provider failure for a permanently invalid thesis", async () => {
    const getCandles = vi.fn(async () => {
      throw new Error("temporary provider outage");
    });
    const revalidator = new PublicSpotPaperSignalRevalidator({ getCandles }, () => now);

    const result = await revalidator.revalidate(createSignal());

    expect(result.status).toBe("inconclusive");
    expect(result.reasonCode).toBe("market_data_unavailable");
  });
});
