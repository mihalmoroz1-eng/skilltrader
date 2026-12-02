import { isMarketInterval, type MarketInterval } from "../core/MarketDataTypes";
import type { MarketStreamKey } from "./MarketStreamTypes";

const KUCOIN_STREAM_INTERVALS = new Set(["1m", "3m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "1w"]);

export type MarketStreamRequestInput = {
  exchange: string | null;
  symbol: string | null;
  interval: string | null;
};

export function parseMarketStreamRequest(input: MarketStreamRequestInput): MarketStreamKey | null {
  if (input.exchange !== "binance" && input.exchange !== "okx" && input.exchange !== "bybit" && input.exchange !== "kucoin") return null;
  if (!input.symbol || !/^[A-Z0-9]{2,20}$/.test(input.symbol)) return null;
  if (!input.interval || !isMarketInterval(input.interval)) return null;
  if (input.exchange === "okx" && input.interval === "8h") return null;
  if (input.exchange === "bybit" && (input.interval === "8h" || input.interval === "3d")) return null;
  if (input.exchange === "kucoin" && !KUCOIN_STREAM_INTERVALS.has(input.interval)) return null;

  return {
    exchange: input.exchange,
    symbol: input.symbol,
    interval: input.interval as MarketInterval,
  };
}

export type MarketStreamOriginInput = {
  origin?: string;
  requestHost?: string;
  fetchSite?: string;
  production: boolean;
};

/**
 * EventSource is a read-only GET, so the mutation guard does not apply.
 * Still require an exact same-origin browser request before accepting the
 * cookie-authenticated stream. No cross-site or merely same-site requests.
 */
export function isSameOriginMarketStreamAllowed(input: MarketStreamOriginInput): boolean {
  const requestHost = input.requestHost?.trim().toLowerCase();
  if (!requestHost) return false;

  if (input.origin) {
    try {
      const origin = new URL(input.origin);
      if (origin.username || origin.password || origin.host.toLowerCase() !== requestHost) return false;
      if (origin.protocol === "https:") return true;
      return !input.production &&
        origin.protocol === "http:" &&
        /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestHost);
    } catch {
      return false;
    }
  }

  return input.fetchSite?.toLowerCase() === "same-origin";
}
