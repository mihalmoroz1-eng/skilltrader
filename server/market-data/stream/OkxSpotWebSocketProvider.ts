import { normalizeOkxKlines } from "../core/OkxMarketDataNormalizer";
import { toOkxSpotInstrumentId } from "../providers/OkxSpotProvider";
import type { MarketStreamKey, MarketStreamPayload, MarketStreamProvider } from "./MarketStreamTypes";

type OkxSocket = {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
};
export type OkxSocketFactory = (url: string) => OkxSocket;
export type OkxStreamOptions = {
  socketFactory?: OkxSocketFactory;
  baseUrl?: string;
  connectionTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  stableConnectionMs?: number;
  random?: () => number;
};

const CHANNELS: Partial<Record<string, string>> = {
  "1m": "candle1m", "3m": "candle3m", "5m": "candle5m", "15m": "candle15m", "30m": "candle30m",
  "1h": "candle1H", "2h": "candle2H", "4h": "candle4H", "6h": "candle6H",
  "12h": "candle12H", "1d": "candle1D", "3d": "candle3D", "1w": "candle1W", "1M": "candle1Mutc",
};

function decode(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  return null;
}
function timestamp(value: unknown): number | null {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
function nextOpen(openTime: number, interval: string): number | null {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  if (match[2] === "M") {
    const date = new Date(openTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1);
  }
  const scale: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  return openTime + amount * scale[match[2]];
}

/** Public OKX Spot candlestick stream. Uses no credentials and never submits orders. */
export class OkxSpotWebSocketProvider implements MarketStreamProvider {
  readonly exchange = "okx" as const;
  private readonly socketFactory: OkxSocketFactory;
  private readonly baseUrl: string;
  private readonly connectionTimeoutMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly heartbeatTimeoutMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly stableConnectionMs: number;
  private readonly random: () => number;

  constructor(options: OkxStreamOptions = {}) {
    this.socketFactory = options.socketFactory ?? (url => {
      if (typeof globalThis.WebSocket !== "function") throw new Error("Node.js global WebSocket is unavailable");
      return new globalThis.WebSocket(url) as unknown as OkxSocket;
    });
    // OKX retired public port 8443 in October 2026; use the default TLS port 443.
    this.baseUrl = options.baseUrl ?? "wss://ws.okx.com/ws/v5/business";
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
      if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) throw new Error(`${name} must be a positive safe integer`);
    }
    if (this.reconnectMaxDelayMs < this.reconnectBaseDelayMs) throw new Error("reconnectMaxDelayMs must be at least reconnectBaseDelayMs");
  }

  async connect(key: MarketStreamKey, _generation: number, emit: (payload: MarketStreamPayload) => void): Promise<() => void> {
    const instId = toOkxSpotInstrumentId(key.symbol);
    const channel = CHANNELS[key.interval];
    if (!instId || !channel) throw new Error("Unsupported OKX Spot symbol or interval");
    const subscription = JSON.stringify({ op: "subscribe", args: [{ channel, instId }] });
    let disposed = false;
    let current: OkxSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimeout: ReturnType<typeof setTimeout> | null = null;
    let stableTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let latestOpenTime: number | null = null;
    let initialSettled = false;
    let resolveInitial!: (dispose: () => void) => void;
    let rejectInitial!: (error: Error) => void;
    const initial = new Promise<() => void>((resolve, reject) => { resolveInitial = resolve; rejectInitial = reject; });

    const clearHeartbeat = () => {
      if (heartbeatTimer) clearTimeout(heartbeatTimer);
      if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
      heartbeatTimer = null;
      heartbeatTimeout = null;
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (stableTimer) clearTimeout(stableTimer);
      clearHeartbeat();
      reconnectTimer = stableTimer = null;
      const socket = current;
      current = null;
      if (socket) {
        socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
        try { socket.close(); } catch { /* already closed */ }
      }
    };
    const scheduleReconnect = () => {
      if (disposed || reconnectTimer) return;
      clearHeartbeat();
      emit({ eventType: "status", status: "reconnecting", reason: "provider-reconnecting" });
      const ceiling = Math.min(this.reconnectMaxDelayMs, this.reconnectBaseDelayMs * 2 ** Math.min(reconnectAttempt, 16));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => { reconnectTimer = null; openSocket(true); },
        Math.min(this.reconnectMaxDelayMs, Math.round(ceiling * (0.5 + Math.min(1, Math.max(0, this.random()))))));
    };
    const armHeartbeat = (socket: OkxSocket) => {
      if (disposed || current !== socket) return;
      if (heartbeatTimer) clearTimeout(heartbeatTimer);
      heartbeatTimer = setTimeout(() => {
        heartbeatTimer = null;
        if (disposed || current !== socket) return;
        try { socket.send("ping"); } catch {
          try { socket.close(); } catch { /* ignore */ }
          scheduleReconnect();
          return;
        }
        heartbeatTimeout = setTimeout(() => {
          heartbeatTimeout = null;
          if (!disposed && current === socket) {
            try { socket.close(); } catch { scheduleReconnect(); }
          }
        }, this.heartbeatTimeoutMs);
      }, this.heartbeatIntervalMs);
    };
    const process = (raw: string, socket: OkxSocket, onSubscribed: () => void) => {
      // OKX heartbeat replies are the literal text "pong", not JSON.
      if (raw === "pong") {
        if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
        return;
      }
      let message: unknown;
      try { message = JSON.parse(raw) as unknown; } catch { emit({ eventType: "status", status: "degraded", reason: "provider-error" }); return; }
      if (!message || typeof message !== "object") return;
      const root = message as Record<string, unknown>;
      if (root.event === "error") {
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          clearHeartbeat();
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          try { socket.close(); } catch { /* ignore */ }
          rejectInitial(new Error("OKX rejected the public candle subscription"));
        } else {
          try { socket.close(); } catch { scheduleReconnect(); }
        }
        return;
      }
      if (root.event === "subscribe") {
        onSubscribed();
        if (!initialSettled) {
          initialSettled = true;
          resolveInitial(dispose);
        } else {
          emit({ eventType: "status", status: "live", reason: "provider-ready" });
          stableTimer = setTimeout(() => {
            stableTimer = null;
            if (!disposed && current === socket) reconnectAttempt = 0;
          }, this.stableConnectionMs);
        }
        return;
      }
      if (raw === "pong") {
        if (heartbeatTimeout) clearTimeout(heartbeatTimeout);
        heartbeatTimeout = null;
        return;
      }
      const arg = root.arg as Record<string, unknown> | undefined;
      if (arg?.channel !== channel || arg?.instId !== instId || !Array.isArray(root.data)) return;
      for (const row of root.data) {
        if (!Array.isArray(row)) continue;
        try {
          const candle = normalizeOkxKlines([row], key.interval)[0];
          if (!candle) continue;
          if (latestOpenTime !== null) {
            const expected = nextOpen(latestOpenTime, key.interval);
            if (expected !== null && candle.openTime > expected) emit({ eventType: "gap", sourceEventTime: null, reason: "missing-candle", expected, received: candle.openTime });
            if (candle.openTime < latestOpenTime) continue;
          }
          latestOpenTime = Math.max(latestOpenTime ?? 0, candle.openTime);
          emit({ eventType: "candle", sourceEventTime: null, candle, isFinal: row[8] === "1" });
        } catch {
          emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        }
      }
    };
    const openSocket = (reconnect: boolean) => {
      if (disposed) return;
      let socket: OkxSocket;
      try { socket = this.socketFactory(this.baseUrl); }
      catch (error) {
        if (!initialSettled) { initialSettled = true; rejectInitial(error instanceof Error ? error : new Error("Unable to create OKX WebSocket")); }
        else scheduleReconnect();
        return;
      }
      current = socket;
      let opened = false;
      let subscriptionAcknowledged = false;
      const timeout = setTimeout(() => {
        if (subscriptionAcknowledged || disposed || current !== socket) return;
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          clearHeartbeat();
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          try { socket.close(); } catch { /* ignore */ }
          rejectInitial(new Error("OKX WebSocket connection timed out"));
        } else {
          try { socket.close(); } catch { /* ignore */ }
          scheduleReconnect();
        }
      }, this.connectionTimeoutMs);
      socket.onopen = () => {
        if (disposed || current !== socket) { try { socket.close(); } catch { /* ignore */ } return; }
        opened = true;
        socket.send(subscription);
      };
      socket.onmessage = event => {
        if (disposed || current !== socket || !opened) return;
        const raw = decode(event.data);
        if (raw !== null) process(raw, socket, () => {
          subscriptionAcknowledged = true;
          clearTimeout(timeout);
          armHeartbeat(socket);
        });
        if (subscriptionAcknowledged) armHeartbeat(socket);
      };
      socket.onerror = () => { /* close event owns reconnect scheduling */ };
      socket.onclose = () => {
        clearTimeout(timeout);
        clearHeartbeat();
        if (current === socket) current = null;
        if (disposed) return;
        if (!initialSettled) { initialSettled = true; rejectInitial(new Error("OKX WebSocket closed before subscription")); return; }
        scheduleReconnect();
      };
      if (reconnect) clearStableTimer();
      function clearStableTimer() {
        if (stableTimer) clearTimeout(stableTimer);
        stableTimer = null;
      }
    };
    openSocket(false);
    return initial;
  }
}
