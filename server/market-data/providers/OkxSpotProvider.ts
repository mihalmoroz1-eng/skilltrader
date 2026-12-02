import { isMarketInterval, type MarketDataProvider, type MarketCandle, type MarketInterval } from "../core/MarketDataTypes";
import { normalizeOkxKlines } from "../core/OkxMarketDataNormalizer";
import { MarketDataProviderError } from "./BinanceSpotProvider";
import { fetchWithRetry, type ProviderRetryOptions } from "./retryFetch";

const BASE_URL = "https://www.okx.com";
const MAX_RESPONSE_BYTES = 1_048_576;
const OKX_BARS: Partial<Record<MarketInterval, string>> = {
  "1m": "1m", "3m": "3m", "5m": "5m", "15m": "15m", "30m": "30m",
  "1h": "1H", "2h": "2H", "4h": "4H", "6h": "6H", "12h": "12H",
  "1d": "1D", "3d": "3D", "1w": "1W", "1M": "1Mutc",
};
const QUOTE_ASSETS = ["USDT", "USDC", "USD", "EUR", "BTC", "ETH"] as const;

export function toOkxSpotInstrumentId(symbol: string): string | null {
  for (const quote of QUOTE_ASSETS) {
    if (symbol.endsWith(quote) && symbol.length > quote.length) {
      const base = symbol.slice(0, -quote.length);
      return `${base}-${quote}`;
    }
  }
  return null;
}

async function cancelBody(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* preserve provider status */ }
}

async function readJson(response: Response): Promise<unknown> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && /^[0-9]+$/.test(contentLength) && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await cancelBody(response);
    throw new MarketDataProviderError("OKX response exceeded the configured size limit", "response-too-large", response.status);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      throw new MarketDataProviderError("OKX response exceeded the configured size limit", "response-too-large", response.status);
    }
    try { return JSON.parse(text) as unknown; }
    catch { throw new MarketDataProviderError("OKX returned invalid JSON", "invalid-json", response.status); }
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
        throw new MarketDataProviderError("OKX response exceeded the configured size limit", "response-too-large", response.status);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MarketDataProviderError) throw error;
    const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new MarketDataProviderError(timeout ? "OKX response body timed out" : "OKX response stream failed",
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
    throw new MarketDataProviderError("OKX returned invalid JSON", "invalid-json", response.status);
  }
}

export class OkxSpotProvider implements MarketDataProvider {
  readonly id = "okx-spot";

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
      throw new MarketDataProviderError("Invalid OKX market data request", "invalid-request");
    }
    const instId = toOkxSpotInstrumentId(symbol);
    const bar = OKX_BARS[interval];
    if (!instId || !bar) {
      throw new MarketDataProviderError("Unsupported OKX spot symbol or candle interval", "invalid-request");
    }

    const rows: unknown[][] = [];
    const seen = new Set<string>();
    let after: string | undefined;
    const maxPages = Math.ceil(limit / 300) + 1;

    for (let page = 0; page < maxPages && rows.length < limit; page += 1) {
      const pageLimit = Math.min(300, limit - rows.length);
      const url = new URL("/api/v5/market/candles", BASE_URL);
      url.searchParams.set("instId", instId);
      url.searchParams.set("bar", bar);
      url.searchParams.set("limit", String(pageLimit));
      if (after) url.searchParams.set("after", after);

      let response: Response;
      try {
        response = await fetchWithRetry(() => this.fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        }), this.retryOptions);
      } catch (error) {
        const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new MarketDataProviderError(timeout ? "OKX request timed out" : "OKX request failed",
          timeout ? "timeout" : "network");
      }

      if (!response.ok) {
        const status = response.status;
        await cancelBody(response);
        if (status === 418 || status === 429) {
          throw new MarketDataProviderError("OKX rate limit or temporary restriction", "rate-limit", status);
        }
        throw new MarketDataProviderError(`OKX returned HTTP ${status}`, "http", status);
      }

      const payload = await readJson(response);
      if (!payload || typeof payload !== "object" || !("code" in payload) ||
          !("data" in payload) || !Array.isArray(payload.data)) {
        throw new MarketDataProviderError("OKX returned an invalid response envelope", "invalid-json", response.status);
      }
      if (payload.code !== "0") {
        const rateLimited = payload.code === "50011" || payload.code === "50040";
        throw new MarketDataProviderError("OKX rejected the public market data request",
          rateLimited ? "rate-limit" : "invalid-request", response.status);
      }

      const pageRows = payload.data as unknown[];
      if (pageRows.length > pageLimit || pageRows.some(row => !Array.isArray(row) || typeof row[0] !== "string" || !/^[0-9]+$/.test(row[0]))) {
        throw new MarketDataProviderError("OKX returned malformed candle pagination data", "invalid-json", response.status);
      }
      if (pageRows.length === 0) break;

      let oldest = Number.POSITIVE_INFINITY;
      let added = 0;
      for (const row of pageRows as unknown[][]) {
        const timestamp = row[0] as string;
        const parsed = Number(timestamp);
        if (!Number.isSafeInteger(parsed) || parsed < 0) {
          throw new MarketDataProviderError("OKX returned an invalid candle timestamp", "invalid-json", response.status);
        }
        oldest = Math.min(oldest, parsed);
        if (!seen.has(timestamp)) {
          seen.add(timestamp);
          rows.push(row);
          added += 1;
        }
      }
      if (rows.length >= limit || pageRows.length < pageLimit) break;
      if (added === 0 || !Number.isSafeInteger(oldest) || (after !== undefined && oldest >= Number(after))) {
        throw new MarketDataProviderError("OKX candle pagination did not advance", "invalid-json", response.status);
      }
      after = String(oldest);
    }

    if (rows.length < limit && rows.length > 0 && rows.length >= 300 * maxPages) {
      throw new MarketDataProviderError("OKX candle pagination safety limit reached", "invalid-json");
    }
    return normalizeOkxKlines(rows.slice(0, limit), interval);
  }
}
