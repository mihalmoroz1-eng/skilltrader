import { isMarketInterval, type MarketDataProvider, type MarketCandle, type MarketInterval } from "../core/MarketDataTypes";
import { normalizeKucoinKlines } from "../core/KucoinMarketDataNormalizer";
import { MarketDataProviderError } from "./BinanceSpotProvider";
import { fetchWithRetry, type ProviderRetryOptions } from "./retryFetch";

const BASE_URL = "https://api.kucoin.com";
const MAX_RESPONSE_BYTES = 1_048_576;
const PAGE_INTERVALS = 500;
const KUCOIN_TYPES: Partial<Record<MarketInterval, string>> = {
  "1m": "1min", "3m": "3min", "5m": "5min", "15m": "15min", "30m": "30min",
  "1h": "1hour", "2h": "2hour", "4h": "4hour", "6h": "6hour", "8h": "8hour",
  "12h": "12hour", "1d": "1day", "1w": "1week", "1M": "1month",
};
const QUOTE_ASSETS = ["USDT", "USDC", "USD", "EUR", "BTC", "ETH"] as const;
const INTERVAL_SECONDS: Partial<Record<MarketInterval, number>> = {
  "1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1_800,
  "1h": 3_600, "2h": 7_200, "4h": 14_400, "6h": 21_600,
  "8h": 28_800, "12h": 43_200, "1d": 86_400, "1w": 604_800,
};

export function toKucoinSpotSymbol(symbol: string): string | null {
  for (const quote of QUOTE_ASSETS) {
    if (symbol.endsWith(quote) && symbol.length > quote.length) {
      return symbol.slice(0, -quote.length) + "-" + quote;
    }
  }
  return null;
}

function shiftIntervals(timestampMs: number, interval: MarketInterval, count: number): number {
  if (interval === "1M") {
    const date = new Date(timestampMs);
    date.setUTCDate(1);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCMonth(date.getUTCMonth() - count);
    return date.getTime();
  }
  const seconds = INTERVAL_SECONDS[interval];
  if (!seconds) throw new MarketDataProviderError("Unsupported KuCoin Spot candle interval", "invalid-request");
  return timestampMs - seconds * count * 1000;
}

async function cancelBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* preserve provider status */ }
}

async function readJson(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^[0-9]+$/.test(contentLength) && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await cancelBody(response);
    throw new MarketDataProviderError("KuCoin response exceeded the configured size limit", "response-too-large", response.status);
  }
  if (!response.body) {
    let text: string;
    try { text = await response.text(); }
    catch (error) {
      const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new MarketDataProviderError(timeout ? "KuCoin response body timed out" : "KuCoin response stream failed",
        timeout ? "timeout" : "network", response.status);
    }
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      throw new MarketDataProviderError("KuCoin response exceeded the configured size limit", "response-too-large", response.status);
    }
    try { return JSON.parse(text) as unknown; }
    catch { throw new MarketDataProviderError("KuCoin returned invalid JSON", "invalid-json", response.status); }
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        try { await reader.cancel(); } catch { /* preserve size error */ }
        throw new MarketDataProviderError("KuCoin response exceeded the configured size limit", "response-too-large", response.status);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MarketDataProviderError) throw error;
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new MarketDataProviderError(timeout ? "KuCoin response body timed out" : "KuCoin response stream failed",
      timeout ? "timeout" : "network", response.status);
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    throw new MarketDataProviderError("KuCoin returned invalid JSON", "invalid-json", response.status);
  }
}

export class KucoinSpotProvider implements MarketDataProvider {
  readonly id = "kucoin-spot";

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
    private readonly timeoutMs = 10_000,
    private readonly retryOptions: ProviderRetryOptions = {},
  ) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new Error("timeoutMs must be a supported positive integer");
    }
  }

  async fetchCandles(symbol: string, interval: MarketInterval, limit: number): Promise<MarketCandle[]> {
    if (!/^[A-Z0-9]{2,20}$/.test(symbol) || !isMarketInterval(interval) ||
        !Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new MarketDataProviderError("Invalid KuCoin market data request", "invalid-request");
    }
    const kucoinSymbol = toKucoinSpotSymbol(symbol);
    const type = KUCOIN_TYPES[interval];
    if (!kucoinSymbol || !type) {
      throw new MarketDataProviderError("Unsupported KuCoin Spot symbol or candle interval", "invalid-request");
    }

    const rangeEnd = Date.now();
    const rangeStart = shiftIntervals(rangeEnd, interval, limit);
    let cursorEnd = rangeEnd;
    const rows: unknown[][] = [];
    const seen = new Set<string>();
    const maxPages = Math.ceil(limit / PAGE_INTERVALS) + 1;

    for (let page = 0; page < maxPages && cursorEnd > rangeStart && rows.length < limit; page += 1) {
      const pageStart = Math.max(rangeStart, shiftIntervals(cursorEnd, interval, PAGE_INTERVALS));
      const startAt = Math.floor(pageStart / 1000);
      const endAt = Math.floor(cursorEnd / 1000);
      if (!Number.isSafeInteger(startAt) || !Number.isSafeInteger(endAt) || startAt > endAt) {
        throw new MarketDataProviderError("KuCoin candle pagination range is invalid", "invalid-request");
      }

      const url = new URL("/api/v1/market/candles", BASE_URL);
      url.searchParams.set("symbol", kucoinSymbol);
      url.searchParams.set("type", type);
      url.searchParams.set("startAt", String(startAt));
      url.searchParams.set("endAt", String(endAt));

      let response: Response;
      try {
        response = await fetchWithRetry(() => this.fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        }), this.retryOptions);
      } catch (error) {
        const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new MarketDataProviderError(timeout ? "KuCoin request timed out" : "KuCoin request failed",
          timeout ? "timeout" : "network");
      }

      if (!response.ok) {
        const status = response.status;
        await cancelBody(response);
        if (status === 418 || status === 429) {
          throw new MarketDataProviderError("KuCoin rate limit or temporary restriction", "rate-limit", status);
        }
        throw new MarketDataProviderError("KuCoin returned HTTP " + status, "http", status);
      }

      const payload = await readJson(response);
      if (!payload || typeof payload !== "object" || !("code" in payload) || typeof payload.code !== "string") {
        throw new MarketDataProviderError("KuCoin returned an invalid response envelope", "invalid-json", response.status);
      }
      if (payload.code !== "200000") {
        const rateLimited = payload.code === "429000" || payload.code === "429001";
        if (rateLimited) {
          throw new MarketDataProviderError("KuCoin rate limit exceeded", "rate-limit", response.status);
        }
        if (payload.code === "500000" || payload.code === "503000" || payload.code === "504000") {
          throw new MarketDataProviderError("KuCoin market data service is temporarily unavailable", "http", 503);
        }
        throw new MarketDataProviderError("KuCoin rejected the public Spot market data request", "invalid-request", response.status);
      }
      if (!("data" in payload) || !Array.isArray(payload.data)) {
        throw new MarketDataProviderError("KuCoin returned an invalid candle response envelope", "invalid-json", response.status);
      }

      const pageRows = payload.data as unknown[];
      if (pageRows.length > 1500 || pageRows.some(row => !Array.isArray(row) || row.length < 7 ||
          typeof row[0] !== "string" || !/^[0-9]+$/.test(row[0]))) {
        throw new MarketDataProviderError("KuCoin returned malformed candle pagination data", "invalid-json", response.status);
      }
      for (const row of pageRows as unknown[][]) {
        const timestamp = row[0] as string;
        if (!seen.has(timestamp)) {
          seen.add(timestamp);
          rows.push(row);
        }
      }
      cursorEnd = pageStart - 1;
    }

    return normalizeKucoinKlines(rows, interval).slice(-limit);
  }
}
