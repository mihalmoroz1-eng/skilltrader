import type { MarketCandle, MarketInterval } from "./MarketDataTypes";
import { MarketDataNormalizationError } from "./MarketDataNormalizer";

export class KucoinMarketDataNormalizationError extends MarketDataNormalizationError {
  constructor(message: string) {
    super(message);
    this.name = "KucoinMarketDataNormalizationError";
  }
}

const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const INTERVAL_MS: Partial<Record<MarketInterval, number>> = {
  "1m": 60_000, "3m": 180_000, "5m": 300_000, "15m": 900_000, "30m": 1_800_000,
  "1h": 3_600_000, "2h": 7_200_000, "4h": 14_400_000, "6h": 21_600_000,
  "8h": 28_800_000, "12h": 43_200_000, "1d": 86_400_000, "1w": 604_800_000,
};

function timestamp(value: unknown): number {
  const parsed = typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > Math.floor(Number.MAX_SAFE_INTEGER / 1000)) {
    throw new KucoinMarketDataNormalizationError("Invalid KuCoin candle timestamp");
  }
  return parsed * 1000;
}

function decimal(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 128 || !DECIMAL.test(value)) {
    throw new KucoinMarketDataNormalizationError("Invalid KuCoin decimal field: " + field);
  }
  return value;
}

function candleCloseTime(openTime: number, interval: MarketInterval): number {
  if (interval === "1M") {
    const date = new Date(openTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - 1;
  }
  const duration = INTERVAL_MS[interval];
  if (!duration) throw new KucoinMarketDataNormalizationError("Unsupported KuCoin candle interval");
  return openTime + duration - 1;
}

/** Maps KuCoin Spot [time, open, close, high, low, volume, turnover] rows. */
export function normalizeKucoinKlines(payload: unknown, interval: MarketInterval): MarketCandle[] {
  if (!Array.isArray(payload)) throw new KucoinMarketDataNormalizationError("KuCoin candle data must be an array");
  const candles = payload.map((row, index): MarketCandle => {
    if (!Array.isArray(row) || row.length < 7) {
      throw new KucoinMarketDataNormalizationError("Malformed KuCoin candle at index " + index);
    }
    const openTime = timestamp(row[0]);
    return {
      openTime,
      closeTime: candleCloseTime(openTime, interval),
      open: decimal(row[1], "open"),
      close: decimal(row[2], "close"),
      high: decimal(row[3], "high"),
      low: decimal(row[4], "low"),
      volume: decimal(row[5], "volume"),
      quoteVolume: decimal(row[6], "turnover"),
      // KuCoin Spot candle REST rows do not expose per-candle trade count.
      tradeCount: 0,
    };
  });
  return candles.sort((left, right) => left.openTime - right.openTime);
}
