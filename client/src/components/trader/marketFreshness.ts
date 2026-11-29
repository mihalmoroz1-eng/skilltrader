import type { MarketInterval } from "./marketIntervals";

export const STREAM_STALE_CHECK_MS = 15_000;
const STREAM_STALE_MIN_MS = 5 * 60_000;
const STREAM_STALE_MAX_MS = 24 * 60 * 60_000;

/**
 * Conservative event-age threshold. A candle update is market activity;
 * transport keepalives and WebSocket ping/pong are deliberately not inputs.
 */
export function marketFreshnessThreshold(interval: MarketInterval): number {
  if (interval === "1M") return STREAM_STALE_MAX_MS;
  const match = /^(\d+)(m|h|d|w)$/.exec(interval);
  if (!match) return STREAM_STALE_MIN_MS;

  const amount = Number(match[1]);
  const unitMs = match[2] === "m" ? 60_000
    : match[2] === "h" ? 60 * 60_000
      : match[2] === "d" ? 24 * 60 * 60_000
        : 7 * 24 * 60 * 60_000;

  return Math.min(STREAM_STALE_MAX_MS, Math.max(STREAM_STALE_MIN_MS, amount * unitMs * 5));
}

export function isMarketDataStale(lastMarketEventAt: number | null, now: number, interval: MarketInterval): boolean {
  if (lastMarketEventAt === null || !Number.isSafeInteger(lastMarketEventAt) || !Number.isSafeInteger(now)) return false;
  return now - lastMarketEventAt > marketFreshnessThreshold(interval);
}
