import { normalizeBybitKlines } from "../core/BybitMarketDataNormalizer";
import type { MarketInterval } from "../core/MarketDataTypes";
import type { MarketStreamKey, MarketStreamPayload, MarketStreamProvider } from "./MarketStreamTypes";

type BybitSocket = {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
};
export type BybitSocketFactory = (url: string) => BybitSocket;
export type BybitStreamOptions = {
  socketFactory?: BybitSocketFactory;
  baseUrl?: string;
  connectionTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  stableConnectionMs?: number;
  random?: () => number;
};

const BYBIT_INTERVALS: Partial<Record<string, string>> = {
  "1m": "1", "3m": "3", "5m": "5", "15m": "15", "30m": "30",
  "1h": "60", "2h": "120", "4h": "240", "6h": "360", "12h": "720",
  "1d": "D", "1w": "W", "1M": "M",
};

function decode(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return null;
}

function safeTimestamp(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function nextOpenTime(openTime: number, interval: string): number | null {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  if (match[2] === "M") {
    const date = new Date(openTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1);
  }
  const multipliers: Record<string, number> = {
    m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000,
  };
  const next = openTime + amount * multipliers[match[2]];
  return Number.isSafeInteger(next) ? next : null;
}

function parseBybitCandle(value: unknown, interval: MarketInterval, providerInterval: string) {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.interval !== "string" || row.interval !== providerInterval ||
      typeof row.confirm !== "boolean") return null;
  const start = safeTimestamp(row.start);
  const end = safeTimestamp(row.end);
  if (start === null || end === null || end < start) return null;
  const normalized = normalizeBybitKlines([[
    String(start), row.open, row.high, row.low, row.close, row.volume, row.turnover,
  ]], interval)[0];
  if (!normalized || normalized.closeTime !== end) return null;
  return { candle: normalized, isFinal: row.confirm };
}

/** Public Bybit V5 Spot kline stream. No credentials or order-entry channel is used. */
export class BybitSpotWebSocketProvider implements MarketStreamProvider {
  readonly exchange = "bybit" as const;
  private readonly socketFactory: BybitSocketFactory;
  private readonly baseUrl: string;
  private readonly connectionTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly stableConnectionMs: number;
  private readonly random: () => number;

  constructor(options: BybitStreamOptions = {}) {
    this.socketFactory = options.socketFactory ?? (url => {
      if (typeof globalThis.WebSocket !== "function") {
        throw new Error("Node.js global WebSocket is unavailable");
      }
      return new globalThis.WebSocket(url) as unknown as BybitSocket;
    });
    this.baseUrl = options.baseUrl ?? "wss://stream.bybit.com/v5/public/spot";
    this.connectionTimeoutMs = options.connectionTimeoutMs ?? 10_000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 8_000;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 500;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 30_000;
    this.stableConnectionMs = options.stableConnectionMs ?? 30_000;
    this.random = options.random ?? Math.random;

    for (const [name, value] of Object.entries({
      connectionTimeoutMs: this.connectionTimeoutMs,
      heartbeatIntervalMs: this.heartbeatIntervalMs,
      heartbeatTimeoutMs: this.heartbeatTimeoutMs,
      reconnectBaseDelayMs: this.reconnectBaseDelayMs,
      reconnectMaxDelayMs: this.reconnectMaxDelayMs,
      stableConnectionMs: this.stableConnectionMs,
    })) {
      if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
        throw new Error(name + " must be a positive safe integer");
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
    const interval = BYBIT_INTERVALS[key.interval];
    if (!interval || key.exchange !== "bybit" || !/^[A-Z0-9]{2,20}$/.test(key.symbol)) {
      throw new Error("Unsupported Bybit Spot symbol or candle interval");
    }
    const topic = "kline." + interval + "." + key.symbol;
    const subscription = JSON.stringify({ op: "subscribe", args: [topic] });
    let disposed = false;
    let currentSocket: BybitSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimeout: ReturnType<typeof setTimeout> | null = null;
    let stableTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let latestOpenTime: number | null = null;
    let initialSettled = false;
    let resolveInitial!: (dispose: () => void) => void;
    let rejectInitial!: (error: Error) => void;

    const initialConnection = new Promise<() => void>((resolve, reject) => {
      resolveInitial = resolve;
      rejectInitial = reject;
    });

    const clearStableTimer = () => {
      if (stableTimer !== null) clearTimeout(stableTimer);
      stableTimer = null;
    };
    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) clearTimeout(heartbeatTimer);
      if (heartbeatTimeout !== null) clearTimeout(heartbeatTimeout);
      heartbeatTimer = null;
      heartbeatTimeout = null;
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      clearStableTimer();
      clearHeartbeat();
      const socket = currentSocket;
      currentSocket = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try { socket.close(); } catch { /* already closing */ }
      }
    };
    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      clearHeartbeat();
      emit({ eventType: "status", status: "reconnecting", reason: "provider-reconnecting" });
      const exponent = Math.min(reconnectAttempt, 16);
      const ceiling = Math.min(this.reconnectMaxDelayMs, this.reconnectBaseDelayMs * 2 ** exponent);
      const jitter = 0.5 + Math.min(1, Math.max(0, this.random()));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        openSocket(true);
      }, Math.min(this.reconnectMaxDelayMs, Math.round(ceiling * jitter)));
    };
    const armHeartbeat = (socket: BybitSocket) => {
      if (disposed || currentSocket !== socket) return;
      if (heartbeatTimer !== null) clearTimeout(heartbeatTimer);
      heartbeatTimer = setTimeout(() => {
        heartbeatTimer = null;
        if (disposed || currentSocket !== socket) return;
        try {
          socket.send(JSON.stringify({ op: "ping" }));
        } catch {
          try { socket.close(); } catch { scheduleReconnect(); }
          return;
        }
        heartbeatTimeout = setTimeout(() => {
          heartbeatTimeout = null;
          if (!disposed && currentSocket === socket) {
            try { socket.close(); } catch { scheduleReconnect(); }
          }
        }, this.heartbeatTimeoutMs);
      }, this.heartbeatIntervalMs);
    };

    const processMessage = (raw: string, socket: BybitSocket, onSubscribed: () => void) => {
      let message: unknown;
      try {
        message = JSON.parse(raw) as unknown;
      } catch {
        emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        return;
      }
      if (!message || typeof message !== "object") return;
      const root = message as Record<string, unknown>;

      if (root.op === "pong") {
        if (heartbeatTimeout !== null) clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
        armHeartbeat(socket);
        return;
      }
      if (root.op === "subscribe") {
        if (root.success === true) {
          onSubscribed();
          if (!initialSettled) {
            initialSettled = true;
            resolveInitial(dispose);
          } else {
            emit({ eventType: "status", status: "live", reason: "provider-ready" });
            clearStableTimer();
            stableTimer = setTimeout(() => {
              stableTimer = null;
              if (!disposed && currentSocket === socket) reconnectAttempt = 0;
            }, this.stableConnectionMs);
          }
        } else if (root.success === false) {
          if (!initialSettled) {
            initialSettled = true;
            disposed = true;
            clearHeartbeat();
            socket.onopen = null;
            socket.onmessage = null;
            socket.onerror = null;
            socket.onclose = null;
            try { socket.close(); } catch { /* ignore */ }
            rejectInitial(new Error("Bybit rejected the public Spot kline subscription"));
          } else {
            try { socket.close(); } catch { scheduleReconnect(); }
          }
        }
        return;
      }

      if (root.op === "ping") {
        try { socket.send(JSON.stringify({ op: "pong" })); } catch { /* wait for close */ }
        return;
      }

      if (root.topic !== topic || !Array.isArray(root.data)) return;
      const sourceEventTime = safeTimestamp(root.ts);
      for (const value of root.data) {
        try {
          const parsed = parseBybitCandle(value, key.interval, interval);
          if (!parsed) {
            emit({ eventType: "status", status: "degraded", reason: "provider-error" });
            continue;
          }
          const candle = parsed.candle;
          if (latestOpenTime !== null) {
            const expected = nextOpenTime(latestOpenTime, key.interval);
            if (expected !== null && candle.openTime > expected) {
              emit({
                eventType: "gap",
                sourceEventTime,
                reason: "missing-candle",
                expected,
                received: candle.openTime,
              });
            }
            if (candle.openTime < latestOpenTime) continue;
          }
          latestOpenTime = Math.max(latestOpenTime ?? 0, candle.openTime);
          emit({ eventType: "candle", sourceEventTime, candle, isFinal: parsed.isFinal });
        } catch {
          emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        }
      }
    };

    const openSocket = (isReconnect: boolean) => {
      if (disposed) return;
      let socket: BybitSocket;
      try {
        socket = this.socketFactory(this.baseUrl);
      } catch (error) {
        if (!initialSettled) {
          initialSettled = true;
          rejectInitial(error instanceof Error ? error : new Error("Unable to create Bybit WebSocket"));
        } else {
          scheduleReconnect();
        }
        return;
      }
      currentSocket = socket;
      let opened = false;
      let subscriptionAcknowledged = false;

      const timeout = setTimeout(() => {
        if (subscriptionAcknowledged || disposed || currentSocket !== socket) return;
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          clearHeartbeat();
          socket.onopen = null;
          socket.onmessage = null;
          socket.onerror = null;
          socket.onclose = null;
          try { socket.close(); } catch { /* ignore */ }
          rejectInitial(new Error("Bybit WebSocket connection or subscription timed out"));
        } else {
          try { socket.close(); } catch { scheduleReconnect(); }
        }
      }, this.connectionTimeoutMs);

      socket.onopen = () => {
        if (disposed || currentSocket !== socket) {
          try { socket.close(); } catch { /* ignore */ }
          return;
        }
        opened = true;
        socket.send(subscription);
      };
      socket.onmessage = event => {
        if (disposed || currentSocket !== socket || !opened) return;
        const raw = decode(event.data);
        if (raw !== null) processMessage(raw, socket, () => {
          subscriptionAcknowledged = true;
          clearTimeout(timeout);
          armHeartbeat(socket);
        });
        if (subscriptionAcknowledged) armHeartbeat(socket);
      };
      socket.onerror = () => {
        // The close event owns reconnection scheduling.
      };
      socket.onclose = () => {
        clearTimeout(timeout);
        clearHeartbeat();
        clearStableTimer();
        if (currentSocket === socket) currentSocket = null;
        if (disposed) return;
        if (!initialSettled) {
          initialSettled = true;
          rejectInitial(new Error("Bybit WebSocket closed before subscription"));
          return;
        }
        scheduleReconnect();
      };

      if (isReconnect) clearStableTimer();
    };

    openSocket(false);
    return initialConnection;
  }
}
