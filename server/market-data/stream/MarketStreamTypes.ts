import { isMarketInterval, type MarketCandle, type MarketInterval } from "../core/MarketDataTypes";

export const MARKET_STREAM_EXCHANGES = ["binance", "okx", "bybit", "kucoin"] as const;
export type MarketStreamExchange = (typeof MARKET_STREAM_EXCHANGES)[number];

export const MARKET_STREAM_STATUSES = [
  "connecting",
  "live",
  "reconnecting",
  "degraded",
  "stopped",
] as const;
export type MarketStreamStatus = (typeof MARKET_STREAM_STATUSES)[number];

export type MarketStreamKey = {
  exchange: MarketStreamExchange;
  symbol: string;
  interval: MarketInterval;
};

type MarketStreamEventBase = MarketStreamKey & {
  schemaVersion: 1;
  receivedAt: number;
  connectionGeneration: number;
  sourceEventTime: number | null;
};

export type MarketStreamPayload =
  | {
      eventType: "candle";
      sourceEventTime?: number | null;
      candle: MarketCandle;
      isFinal: boolean;
    }
  | {
      eventType: "gap";
      sourceEventTime?: number | null;
      reason: "missing-candle" | "sequence-gap" | "provider-reset";
      expected?: number;
      received?: number;
    }
  | {
      eventType: "status";
      sourceEventTime?: number | null;
      status: MarketStreamStatus;
      reason?: "provider-connecting" | "provider-ready" | "provider-reconnecting" | "provider-error" | "stopped";
    }
  | {
      eventType: "heartbeat";
      sourceEventTime?: number | null;
    };

export type MarketStreamEvent = MarketStreamEventBase & MarketStreamPayload;

export type MarketStreamListener = (event: MarketStreamEvent) => void;

export type MarketStreamProvider = {
  readonly exchange: MarketStreamExchange;
  /**
   * Resolve only after the upstream subscription is acknowledged.
   * The returned function must close only the connection owned by this subscription.
   */
  connect(
    key: MarketStreamKey,
    generation: number,
    emit: (payload: MarketStreamPayload) => void,
  ): Promise<() => void>;
};

export function normalizeMarketStreamKey(input: MarketStreamKey): MarketStreamKey {
  if (!input || typeof input !== "object") throw new Error("A market stream key is required");
  if (!(MARKET_STREAM_EXCHANGES as readonly unknown[]).includes(input.exchange)) {
    throw new Error("Unsupported market stream exchange");
  }
  if (typeof input.symbol !== "string" || !/^[A-Z0-9]{2,20}$/.test(input.symbol)) {
    throw new Error("Invalid market stream symbol");
  }
  if (typeof input.interval !== "string" || !isMarketInterval(input.interval)) {
    throw new Error("Unsupported market stream interval");
  }
  return { exchange: input.exchange, symbol: input.symbol, interval: input.interval };
}

export function marketStreamKeyId(key: MarketStreamKey): string {
  return `${key.exchange}:${key.symbol}:${key.interval}`;
}

export function isValidStreamTimestamp(value: number | null | undefined): value is number | null {
  return value === null || value === undefined || (Number.isSafeInteger(value) && value >= 0);
}
