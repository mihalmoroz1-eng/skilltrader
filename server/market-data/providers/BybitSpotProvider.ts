import { isMarketInterval, type MarketDataProvider, type MarketCandle, type MarketInterval } from "../core/MarketDataTypes";
import { normalizeBybitKlines } from "../core/BybitMarketDataNormalizer";
import { MarketDataProviderError } from "./BinanceSpotProvider";
import { fetchWithRetry, type ProviderRetryOptions } from "./retryFetch";

const BASE_URL = "https://api.bybit.com";
const MAX_RESPONSE_BYTES = 1_048_576;
const BYBIT_INTERVALS: Partial<Record<MarketInterval, string>> = {
  "1m": "1", "3m": "3", "5m": "5", "15m": "15", "30m": "30",
  "1h": "60", "2h": "120", "4h": "240", "6h": "360", "12h": "720",
  "1d": "D", "1w": "W", "1M": "M",
};

async function cancelBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* preserve provider status */ }
}

async function readJson(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^[0-9]+$/.test(contentLength) && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await cancelBody(response);
    throw new MarketDataProviderError("Bybit response exceeded the configured size limit", "response-too-large", response.status);
  }
  if (!response.body) {
    let text: string;
    try { text = await response.text(); }
    catch (error) {
      const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new MarketDataProviderError(timeout ? "Bybit response body timed out" : "Bybit response stream failed",
        timeout ? "timeout" : "network", response.status);
    }
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      throw new MarketDataProviderError("Bybit response exceeded the configured size limit", "response-too-large", response.status);
    }
    try { return JSON.parse(text) as unknown; }
    catch { throw new MarketDataProviderError("Bybit returned invalid JSON", "invalid-json", response.status); }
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
        throw new MarketDataProviderError("Bybit response exceeded the configured size limit", "response-too-large", response.status);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MarketDataProviderError) throw error;
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new MarketDataProviderError(timeout ? "Bybit response body timed out" : "Bybit response stream failed",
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
    throw new MarketDataProviderError("Bybit returned invalid JSON", "invalid-json", response.status);
  }
}

export class BybitSpotProvider implements MarketDataProvider {
  readonly id = "bybit-spot";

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
      throw new MarketDataProviderError("Invalid Bybit market data request", "invalid-request");
    }
    const bybitInterval = BYBIT_INTERVALS[interval];
    if (!bybitInterval) {
      throw new MarketDataProviderError("Unsupported Bybit Spot candle interval", "invalid-request");
    }

    const url = new URL("/v5/market/kline", BASE_URL);
    url.searchParams.set("category", "spot");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", bybitInterval);
    url.searchParams.set("limit", String(limit));

    let response: Response;
    try {
      response = await fetchWithRetry(() => this.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      }), this.retryOptions);
    } catch (error) {
      const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new MarketDataProviderError(timeout ? "Bybit request timed out" : "Bybit request failed",
        timeout ? "timeout" : "network");
    }

    if (!response.ok) {
      const status = response.status;
      await cancelBody(response);
      if (status === 418 || status === 429) {
        throw new MarketDataProviderError("Bybit rate limit or temporary restriction", "rate-limit", status);
      }
      throw new MarketDataProviderError("Bybit returned HTTP " + status, "http", status);
    }

    const payload = await readJson(response);
    if (!payload || typeof payload !== "object" || !("retCode" in payload) || typeof payload.retCode !== "number") {
      throw new MarketDataProviderError("Bybit returned an invalid response envelope", "invalid-json", response.status);
    }
    if (payload.retCode !== 0) {
      const rateLimited = payload.retCode === 10006 || payload.retCode === 10018 || payload.retCode === 10429;
      throw new MarketDataProviderError("Bybit rejected the public Spot market data request",
        rateLimited ? "rate-limit" : "invalid-request", response.status);
    }
    if (!("result" in payload) || !payload.result || typeof payload.result !== "object" ||
        !("list" in payload.result) || !Array.isArray(payload.result.list)) {
      throw new MarketDataProviderError("Bybit returned an invalid candle response envelope", "invalid-json", response.status);
    }

    const rows = payload.result.list as unknown[];
    if (rows.length > limit || rows.some(row => !Array.isArray(row) || row.length < 7 ||
        typeof row[0] !== "string" || !/^[0-9]+$/.test(row[0]))) {
      throw new MarketDataProviderError("Bybit returned malformed candle data", "invalid-json", response.status);
    }
    return normalizeBybitKlines(rows, interval);
  }
}
