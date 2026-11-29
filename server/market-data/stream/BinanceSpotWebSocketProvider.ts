import { normalizeBinanceKlines } from "../core/MarketDataNormalizer";
import type { MarketStreamKey, MarketStreamPayload, MarketStreamProvider } from "./MarketStreamTypes";

type BinanceSocketMessage = { data: unknown };
type BinanceSocketClose = { code?: number; reason?: string };

type BinanceSocket = {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: BinanceSocketMessage) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: BinanceSocketClose) => void) | null;
  close(): void;
};

export type BinanceSocketFactory = (url: string) => BinanceSocket;

export type BinanceStreamOptions = {
  socketFactory?: BinanceSocketFactory;
  baseUrl?: string;
  initialConnectionTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  stableConnectionMs?: number;
  random?: () => number;
};

const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

function safeTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function nextOpenTime(openTime: number, interval: string): number | null {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;

  const unit = match[2];
  if (unit === "M") {
    const date = new Date(openTime);
    // Binance monthly klines open on the first UTC day of each month.
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1);
  }
  const multipliers: Record<string, number> = {
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  };
  const result = openTime + amount * multipliers[unit];
  return Number.isSafeInteger(result) ? result : null;
}

function decodeMessage(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return null;
}

function buildStreamUrl(baseUrl: string, key: MarketStreamKey): string {
  const streamPath = `${key.symbol.toLowerCase()}@kline_${key.interval}`;
  const url = new URL(streamPath, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  return url.toString();
}

/**
 * Public Binance Spot kline stream. No API credentials or trading endpoints are used.
 * Reconnects with bounded exponential backoff and jitter after an established connection drops.
 */
export class BinanceSpotWebSocketProvider implements MarketStreamProvider {
  readonly exchange = "binance" as const;

  private readonly socketFactory: BinanceSocketFactory;
  private readonly baseUrl: string;
  private readonly initialConnectionTimeoutMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly stableConnectionMs: number;
  private readonly random: () => number;

  constructor(options: BinanceStreamOptions = {}) {
    this.socketFactory = options.socketFactory ?? (url => {
      if (typeof globalThis.WebSocket !== "function") {
        throw new Error("This Node.js runtime does not provide a global WebSocket implementation");
      }
      return new globalThis.WebSocket(url) as unknown as BinanceSocket;
    });
    this.baseUrl = options.baseUrl ?? "wss://stream.binance.com:9443/ws";
    this.initialConnectionTimeoutMs = options.initialConnectionTimeoutMs ?? 10_000;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 500;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 30_000;
    this.stableConnectionMs = options.stableConnectionMs ?? 30_000;
    this.random = options.random ?? Math.random;

    for (const [name, value] of [
      ["initialConnectionTimeoutMs", this.initialConnectionTimeoutMs],
      ["reconnectBaseDelayMs", this.reconnectBaseDelayMs],
      ["reconnectMaxDelayMs", this.reconnectMaxDelayMs],
      ["stableConnectionMs", this.stableConnectionMs],
    ] as const) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
        throw new Error(`${name} must be a positive safe integer`);
      }
    }
    if (this.reconnectMaxDelayMs < this.reconnectBaseDelayMs) {
      throw new Error("reconnectMaxDelayMs must be at least reconnectBaseDelayMs");
    }
  }

  async connect(
    key: MarketStreamKey,
    _generation: number,
    emit: (payload: MarketStreamPayload) => void,
  ): Promise<() => void> {
    const url = buildStreamUrl(this.baseUrl, key);
    let disposed = false;
    let currentSocket: BinanceSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let latestOpenTime: number | null = null;
    let initialSettled = false;
    let resolveInitial!: (dispose: () => void) => void;
    let rejectInitial!: (error: Error) => void;

    const initialConnection = new Promise<() => void>((resolve, reject) => {
      resolveInitial = resolve;
      rejectInitial = reject;
    });

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
    };

    const clearStableConnectionTimer = () => {
      if (stableConnectionTimer !== null) clearTimeout(stableConnectionTimer);
      stableConnectionTimer = null;
    };

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      clearReconnectTimer();
      clearStableConnectionTimer();
      const socket = currentSocket;
      currentSocket = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try { socket.close(); } catch { /* The socket is already closing. */ }
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      emit({ eventType: "status", status: "reconnecting", reason: "provider-reconnecting" });
      const exponent = Math.min(reconnectAttempt, 16);
      const ceiling = Math.min(this.reconnectMaxDelayMs, this.reconnectBaseDelayMs * 2 ** exponent);
      const jitter = 0.5 + Math.min(1, Math.max(0, this.random()));
      const delay = Math.min(this.reconnectMaxDelayMs, Math.round(ceiling * jitter));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        openSocket(true);
      }, delay);
    };

    const processMessage = (data: unknown) => {
      const raw = decodeMessage(data);
      if (raw === null) return;
      let message: unknown;
      try {
        message = JSON.parse(raw) as unknown;
      } catch {
        emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        return;
      }

      if (!message || typeof message !== "object") return;
      const root = message as Record<string, unknown>;
      const eventTime = safeTimestamp(root.E);
      const kline = root.k;
      if (!kline || typeof kline !== "object") return;
      const candleData = kline as Record<string, unknown>;
      if (candleData.s !== key.symbol || candleData.i !== key.interval) return;

      let normalized;
      try {
        normalized = normalizeBinanceKlines([[
          candleData.t,
          candleData.o,
          candleData.h,
          candleData.l,
          candleData.c,
          candleData.v,
          candleData.T,
          candleData.q,
          candleData.n,
        ]])[0];
      } catch {
        emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        return;
      }

      if (!normalized || ![normalized.open, normalized.high, normalized.low, normalized.close, normalized.volume, normalized.quoteVolume].every(value => DECIMAL.test(value))) return;

      if (latestOpenTime !== null) {
        const expected = nextOpenTime(latestOpenTime, key.interval);
        if (expected !== null && normalized.openTime > expected) {
          emit({
            eventType: "gap",
            sourceEventTime: eventTime,
            reason: "missing-candle",
            expected,
            received: normalized.openTime,
          });
        }
        if (normalized.openTime < latestOpenTime) return;
      }
      latestOpenTime = Math.max(latestOpenTime ?? 0, normalized.openTime);

      emit({
        eventType: "candle",
        sourceEventTime: eventTime,
        candle: normalized,
        isFinal: candleData.x === true,
      });
    };

    const openSocket = (isReconnect: boolean) => {
      if (disposed) return;
      let socket: BinanceSocket;
      try {
        socket = this.socketFactory(url);
      } catch (error) {
        if (!initialSettled) {
          initialSettled = true;
          rejectInitial(error instanceof Error ? error : new Error("Unable to create Binance WebSocket"));
        } else {
          scheduleReconnect();
        }
        return;
      }
      currentSocket = socket;

      let opened = false;
      const timeout = setTimeout(() => {
        if (opened || disposed || currentSocket !== socket) return;
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          currentSocket = null;
          socket.onopen = null;
          socket.onmessage = null;
          socket.onerror = null;
          socket.onclose = null;
          try { socket.close(); } catch { /* Ignore handshake timeout close errors. */ }
          rejectInitial(new Error("Binance WebSocket connection timed out"));
        } else {
          try { socket.close(); } catch { /* Ignore reconnect timeout close errors. */ }
          scheduleReconnect();
        }
      }, this.initialConnectionTimeoutMs);

      socket.onopen = () => {
        if (disposed || currentSocket !== socket) {
          try { socket.close(); } catch { /* Ignore stale socket cleanup errors. */ }
          return;
        }
        opened = true;
        clearTimeout(timeout);
        clearStableConnectionTimer();
        if (!initialSettled) {
          initialSettled = true;
          resolveInitial(dispose);
        } else if (isReconnect) {
          emit({ eventType: "status", status: "live", reason: "provider-ready" });
          stableConnectionTimer = setTimeout(() => {
            stableConnectionTimer = null;
            if (!disposed && currentSocket === socket && opened) reconnectAttempt = 0;
          }, this.stableConnectionMs);
        }
      };

      socket.onmessage = event => {
        if (!disposed && currentSocket === socket && opened) processMessage(event.data);
      };

      socket.onerror = () => {
        if (disposed || currentSocket !== socket) return;
        // Browsers and Node WebSocket implementations follow errors with close.
        // Do not create a parallel reconnect loop here.
      };

      socket.onclose = () => {
        clearTimeout(timeout);
        clearStableConnectionTimer();
        if (currentSocket === socket) currentSocket = null;
        if (disposed) return;
        if (!initialSettled) {
          initialSettled = true;
          rejectInitial(new Error("Binance WebSocket closed before opening"));
          return;
        }
        scheduleReconnect();
      };
    };

    openSocket(false);
    return initialConnection;
  }
}
