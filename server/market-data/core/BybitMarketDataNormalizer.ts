import type { MarketCandle, MarketInterval } from "../core/MarketDataTypes";
import { MarketDataNormalizationError } from "../core/MarketDataNormalizer";

export class BybitMarketDataNormalizationError extends MarketDataNormalizationError {
  constructor(message: string) {
    super(message);
    this.name = "BybitMarketDataNormalizationError";
  }
}

const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const INTERVAL_MS: Partial<Record<MarketInterval, number>> = {
  "1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000,
  "12h": 43_200_000, "1d": 86_400_000, "3d": 259_200_000, "1w": 604_800_000,
};

function timestamp(value: unknown): number {
  const parsed = typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new BybitMarketDataNormalizationError("Invalid Bybit candle timestamp");
  }
  return parsed;
}

function decimal(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 128 || !DECIMAL.test(value)) {
    throw new BybitMarketDataNormalizationError("Invalid Bybit decimal field: " + field);
  }
  return value;
}

function candleCloseTime(openTime: number, interval: MarketInterval): number {
  if (interval === "1M") {
    const date = new Date(openTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 1;
  }
  const duration = INTERVAL_MS[interval];
  if (!duration) throw new BybitMarketDataNormalizationError("Unsupported Bybit candle interval");
  return openTime + duration - 1;
}

/** Maps Bybit V5 Spot [start, open, high, low, close, volume, turnover] rows. */
export function normalizeBybitKlines(payload: unknown, interval: MarketInterval): MarketCandle[] {
  if (!Array.isArray(payload)) throw new BybitMarketDataNormalizationError("Bybit candle data must be an array");
  const candles = payload.map((row, index): MarketCandle => {
    if (!Array.isArray(row) || row.length < 7) {
      throw new BybitMarketDataNormalizationError("Malformed Bybit candle at index " + index);
    }
    const openTime = timestamp(row[0]);
    return {
      openTime,
      closeTime: candleCloseTime(openTime, interval),
      open: decimal(row[1], "open"),
      high: decimal(row[2], "high"),
      low: decimal(row[3], "low"),
      close: decimal(row[4], "close"),
      volume: decimal(row[5], "volume"),
      quoteVolume: decimal(row[6], "turnover"),
      // Bybit V5 Spot kline REST rows do not expose per-candle trade count.
      tradeCount: 0,
    };
  });
  return candles.sort((left, right) => left.openTime - right.openTime);
}
