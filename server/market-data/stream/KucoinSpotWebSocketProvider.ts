import { randomUUID } from "node:crypto";
import { normalizeKucoinKlines } from "../core/KucoinMarketDataNormalizer";
import type { MarketInterval } from "../core/MarketDataTypes";
import { toKucoinSpotSymbol } from "../providers/KucoinSpotProvider";
import type { MarketStreamKey, MarketStreamPayload, MarketStreamProvider } from "./MarketStreamTypes";

type KucoinSocket = {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(): void;
};
export type KucoinSocketFactory = (url: string) => KucoinSocket;
export type KucoinStreamOptions = {
  fetchImpl?: typeof fetch;
  socketFactory?: KucoinSocketFactory;
  tokenRequestTimeoutMs?: number;
  connectionTimeoutMs?: number;
  reconnectBaseDelayMs?: number;
  reconnectMaxDelayMs?: number;
  stableConnectionMs?: number;
  connectionLifetimeMs?: number;
  random?: () => number;
};

type KucoinInstanceServer = {
  endpoint: string;
  pingInterval: number;
  pingTimeout: number;
};

type KucoinConnectionInfo = {
  token: string;
  server: KucoinInstanceServer;
};

const TOKEN_URL = "https://api.kucoin.com/api/v1/bullet-public";
const MAX_TOKEN_RESPONSE_BYTES = 64 * 1024;
const KUCOIN_INTERVALS: Partial<Record<MarketInterval, string>> = {
  "1m": "1min",
  "3m": "3min",
  "15m": "15min",
  "30m": "30min",
  "1h": "1hour",
  "2h": "2hour",
  "4h": "4hour",
  "6h": "6hour",
  "8h": "8hour",
  "12h": "12hour",
  "1d": "1day",
  "1w": "1week",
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

function nextOpenTime(openTime: number, interval: MarketInterval): number | null {
  const match = /^(\d+)([mhdwM])$/.exec(interval);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  if (match[2] === "M") {
    const date = new Date(openTime);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1);
  }
  const multipliers: Record<string, number> = {
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
  };
  const next = openTime + amount * multipliers[match[2]];
  return Number.isSafeInteger(next) ? next : null;
}

function parseConnectionInfo(payload: unknown): KucoinConnectionInfo {
  if (!payload || typeof payload !== "object") throw new Error("KuCoin returned an invalid token response");
  const root = payload as Record<string, unknown>;
  if (root.code !== "200000" || !root.data || typeof root.data !== "object") {
    throw new Error("KuCoin rejected the public WebSocket token request");
  }
  const data = root.data as Record<string, unknown>;
  if (typeof data.token !== "string" || data.token.length < 16 || data.token.length > 4096 ||
      !Array.isArray(data.instanceServers)) {
    throw new Error("KuCoin returned incomplete public WebSocket connection data");
  }

  const server = data.instanceServers.find((candidate): candidate is Record<string, unknown> => {
    if (!candidate || typeof candidate !== "object") return false;
    const value = candidate as Record<string, unknown>;
    return value.protocol === "websocket" && typeof value.endpoint === "string" &&
      typeof value.pingInterval === "number" && typeof value.pingTimeout === "number";
  });
  if (!server) throw new Error("KuCoin did not provide a public WebSocket server");

  const endpoint = new URL(server.endpoint as string);
  const trustedHost = endpoint.hostname === "kucoin.com" || endpoint.hostname.endsWith(".kucoin.com") ||
    endpoint.hostname === "kucoin.tr" || endpoint.hostname.endsWith(".kucoin.tr");
  if (endpoint.protocol !== "wss:" || !trustedHost || endpoint.username || endpoint.password) {
    throw new Error("KuCoin returned an untrusted public WebSocket endpoint");
  }

  const pingInterval = server.pingInterval as number;
  const pingTimeout = server.pingTimeout as number;
  if (!Number.isSafeInteger(pingInterval) || pingInterval < 1_000 || pingInterval > 120_000 ||
      !Number.isSafeInteger(pingTimeout) || pingTimeout < 1_000 || pingTimeout > 60_000) {
    throw new Error("KuCoin returned invalid WebSocket heartbeat settings");
  }
  return {
    token: data.token,
    server: { endpoint: endpoint.toString(), pingInterval, pingTimeout },
  };
}

/** Public KuCoin Classic Spot candle stream. Uses only /bullet-public and public market channels. */
export class KucoinSpotWebSocketProvider implements MarketStreamProvider {
  readonly exchange = "kucoin" as const;
  private readonly fetchImpl: typeof fetch;
  private readonly socketFactory: KucoinSocketFactory;
  private readonly tokenRequestTimeoutMs: number;
  private readonly connectionTimeoutMs: number;
  private readonly reconnectBaseDelayMs: number;
  private readonly reconnectMaxDelayMs: number;
  private readonly stableConnectionMs: number;
  private readonly connectionLifetimeMs: number;
  private readonly random: () => number;

  constructor(options: KucoinStreamOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.socketFactory = options.socketFactory ?? (url => {
      if (typeof globalThis.WebSocket !== "function") {
        throw new Error("Node.js global WebSocket is unavailable");
      }
      return new globalThis.WebSocket(url) as unknown as KucoinSocket;
    });
    this.tokenRequestTimeoutMs = options.tokenRequestTimeoutMs ?? 10_000;
    this.connectionTimeoutMs = options.connectionTimeoutMs ?? 10_000;
    this.reconnectBaseDelayMs = options.reconnectBaseDelayMs ?? 500;
    this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? 30_000;
    this.stableConnectionMs = options.stableConnectionMs ?? 30_000;
    this.connectionLifetimeMs = options.connectionLifetimeMs ?? 23 * 60 * 60 * 1_000;
    this.random = options.random ?? Math.random;

    for (const [name, value] of Object.entries({
      tokenRequestTimeoutMs: this.tokenRequestTimeoutMs,
      connectionTimeoutMs: this.connectionTimeoutMs,
      reconnectBaseDelayMs: this.reconnectBaseDelayMs,
      reconnectMaxDelayMs: this.reconnectMaxDelayMs,
      stableConnectionMs: this.stableConnectionMs,
      connectionLifetimeMs: this.connectionLifetimeMs,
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
    const symbol = toKucoinSpotSymbol(key.symbol);
    const interval = KUCOIN_INTERVALS[key.interval];
    if (key.exchange !== "kucoin" || !symbol || !interval) {
      throw new Error("Unsupported KuCoin Spot symbol or candle interval");
    }

    const topic = "/market/candles:" + symbol + "_" + interval;
    let disposed = false;
    let currentSocket: KucoinSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let handshakeTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    let pongTimer: ReturnType<typeof setTimeout> | null = null;
    let stableTimer: ReturnType<typeof setTimeout> | null = null;
    let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;
    let latestOpenTime: number | null = null;
    let initialSettled = false;
    let resolveInitial!: (dispose: () => void) => void;
    let rejectInitial!: (error: Error) => void;

    const initialConnection = new Promise<() => void>((resolve, reject) => {
      resolveInitial = resolve;
      rejectInitial = reject;
    });

    const clearHandshake = () => {
      if (handshakeTimer !== null) clearTimeout(handshakeTimer);
      handshakeTimer = null;
    };
    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) clearTimeout(heartbeatTimer);
      if (pongTimer !== null) clearTimeout(pongTimer);
      heartbeatTimer = null;
      pongTimer = null;
    };
    const clearConnectionTimers = () => {
      clearHandshake();
      clearHeartbeat();
      if (stableTimer !== null) clearTimeout(stableTimer);
      if (lifetimeTimer !== null) clearTimeout(lifetimeTimer);
      stableTimer = null;
      lifetimeTimer = null;
    };
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      clearConnectionTimers();
      const socket = currentSocket;
      currentSocket = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try { socket.close(); } catch { /* socket is already closing */ }
      }
    };
    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      clearConnectionTimers();
      emit({ eventType: "status", status: "reconnecting", reason: "provider-reconnecting" });
      const exponent = Math.min(reconnectAttempt, 16);
      const ceiling = Math.min(this.reconnectMaxDelayMs, this.reconnectBaseDelayMs * 2 ** exponent);
      const jitter = 0.5 + Math.min(1, Math.max(0, this.random()));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void openSocket(true);
      }, Math.min(this.reconnectMaxDelayMs, Math.round(ceiling * jitter)));
    };
    const fetchConnectionInfo = async (): Promise<KucoinConnectionInfo> => {
      let response: Response;
      try {
        response = await this.fetchImpl(TOKEN_URL, {
          method: "POST",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(this.tokenRequestTimeoutMs),
        });
      } catch (error) {
        const timeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new Error(timeout ? "KuCoin public token request timed out" : "KuCoin public token request failed");
      }
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* preserve generic provider error */ }
        throw new Error("KuCoin public token endpoint returned HTTP " + response.status);
      }
      let raw: string;
      try {
        raw = await response.text();
      } catch {
        throw new Error("KuCoin public token response could not be read");
      }
      if (new TextEncoder().encode(raw).byteLength > MAX_TOKEN_RESPONSE_BYTES) {
        throw new Error("KuCoin public token response exceeded the size limit");
      }
      let payload: unknown;
      try {
        payload = JSON.parse(raw) as unknown;
      } catch {
        throw new Error("KuCoin returned invalid public token JSON");
      }
      return parseConnectionInfo(payload);
    };
    const sendHeartbeat = (socket: KucoinSocket, pingInterval: number, pingTimeout: number) => {
      if (disposed || currentSocket !== socket) return;
      const pingId = randomUUID();
      try {
        socket.send(JSON.stringify({ id: pingId, type: "ping" }));
      } catch {
        try { socket.close(); } catch { scheduleReconnect(); }
        return;
      }
      pongTimer = setTimeout(() => {
        pongTimer = null;
        if (!disposed && currentSocket === socket) {
          try { socket.close(); } catch { scheduleReconnect(); }
        }
      }, pingTimeout);
      heartbeatTimer = setTimeout(() => {
        heartbeatTimer = null;
        if (pongTimer === null && !disposed && currentSocket === socket) {
          sendHeartbeat(socket, pingInterval, pingTimeout);
        }
      }, pingInterval);
    };

    const openSocket = async (isReconnect: boolean): Promise<void> => {
      if (disposed) return;
      let info: KucoinConnectionInfo;
      try {
        info = await fetchConnectionInfo();
      } catch (error) {
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          rejectInitial(error instanceof Error ? error : new Error("KuCoin token request failed"));
        } else {
          scheduleReconnect();
        }
        return;
      }
      if (disposed) return;

      let socket: KucoinSocket;
      const connectionId = randomUUID();
      const subscriptionId = randomUUID();
      const url = new URL(info.server.endpoint);
      url.searchParams.set("token", info.token);
      url.searchParams.set("connectId", connectionId);
      try {
        socket = this.socketFactory(url.toString());
      } catch (error) {
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          rejectInitial(error instanceof Error ? error : new Error("Unable to create KuCoin WebSocket"));
        } else {
          scheduleReconnect();
        }
        return;
      }
      currentSocket = socket;
      let opened = false;
      let welcomed = false;
      let subscribed = false;

      const failInitialConnection = (error: Error) => {
        if (disposed) return;
        initialSettled = true;
        disposed = true;
        clearConnectionTimers();
        if (currentSocket === socket) currentSocket = null;
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        try { socket.close(); } catch { /* ignore */ }
        rejectInitial(error);
      };

      handshakeTimer = setTimeout(() => {
        if (subscribed || disposed || currentSocket !== socket) return;
        if (!initialSettled) {
          failInitialConnection(new Error("KuCoin WebSocket welcome or subscription acknowledgement timed out"));
        } else {
          try { socket.close(); } catch { scheduleReconnect(); }
        }
      }, this.connectionTimeoutMs);

      const armHeartbeat = () => {
        if (!welcomed || disposed || currentSocket !== socket || heartbeatTimer !== null || pongTimer !== null) return;
        heartbeatTimer = setTimeout(() => {
          heartbeatTimer = null;
          if (!disposed && currentSocket === socket) {
            sendHeartbeat(socket, info.server.pingInterval, info.server.pingTimeout);
          }
        }, info.server.pingInterval);
      };

      socket.onopen = () => {
        if (disposed || currentSocket !== socket) {
          try { socket.close(); } catch { /* ignore */ }
          return;
        }
        opened = true;
      };
      socket.onmessage = event => {
        if (disposed || currentSocket !== socket || !opened) return;
        const raw = decode(event.data);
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

        if (root.type === "welcome") {
          if (welcomed) return;
          welcomed = true;
          try {
            socket.send(JSON.stringify({
              id: subscriptionId,
              type: "subscribe",
              topic,
              privateChannel: false,
              response: true,
            }));
          } catch {
            try { socket.close(); } catch { scheduleReconnect(); }
            return;
          }
          armHeartbeat();
          return;
        }

        if (root.type === "pong") {
          if (pongTimer !== null) clearTimeout(pongTimer);
          pongTimer = null;
          armHeartbeat();
          return;
        }
        if (root.type === "ping") {
          try { socket.send(JSON.stringify({ id: root.id, type: "pong" })); } catch {
            try { socket.close(); } catch { scheduleReconnect(); }
          }
          return;
        }
        if (root.type === "error") {
          if (!initialSettled) {
            failInitialConnection(new Error("KuCoin rejected the public candle subscription"));
          } else {
            try { socket.close(); } catch { scheduleReconnect(); }
          }
          return;
        }
        if (root.type === "ack" && root.id === subscriptionId) {
          subscribed = true;
          clearHandshake();
          if (!initialSettled) {
            initialSettled = true;
            resolveInitial(dispose);
          } else {
            emit({ eventType: "status", status: "live", reason: "provider-ready" });
            if (stableTimer !== null) clearTimeout(stableTimer);
            stableTimer = setTimeout(() => {
              stableTimer = null;
              if (!disposed && currentSocket === socket) reconnectAttempt = 0;
            }, this.stableConnectionMs);
          }
          if (lifetimeTimer !== null) clearTimeout(lifetimeTimer);
          lifetimeTimer = setTimeout(() => {
            if (!disposed && currentSocket === socket) {
              try { socket.close(); } catch { scheduleReconnect(); }
            }
          }, this.connectionLifetimeMs);
          armHeartbeat();
          return;
        }

        if (root.topic !== topic || root.type !== "message" || root.subject !== "trade.candles.update" ||
            !root.data || typeof root.data !== "object") return;
        const data = root.data as Record<string, unknown>;
        if (data.symbol !== symbol || !Array.isArray(data.candles)) return;
        try {
          const candle = normalizeKucoinKlines([data.candles], key.interval)[0];
          if (!candle) return;
          if (latestOpenTime !== null) {
            const expected = nextOpenTime(latestOpenTime, key.interval);
            if (expected !== null && candle.openTime > expected) {
              emit({
                eventType: "gap",
                sourceEventTime: null,
                reason: "missing-candle",
                expected,
                received: candle.openTime,
              });
            }
            if (candle.openTime < latestOpenTime) return;
          }
          latestOpenTime = Math.max(latestOpenTime ?? 0, candle.openTime);
          emit({
            eventType: "candle",
            sourceEventTime: null,
            candle,
            // Classic KuCoin candle pushes do not include a final/confirm flag.
            isFinal: Date.now() > candle.closeTime,
          });
        } catch {
          emit({ eventType: "status", status: "degraded", reason: "provider-error" });
        }
      };
      socket.onerror = () => {
        // The close event owns reconnection scheduling.
      };
      socket.onclose = () => {
        clearHandshake();
        clearHeartbeat();
        if (stableTimer !== null) clearTimeout(stableTimer);
        if (lifetimeTimer !== null) clearTimeout(lifetimeTimer);
        stableTimer = null;
        lifetimeTimer = null;
        if (currentSocket === socket) currentSocket = null;
        if (disposed) return;
        if (!initialSettled) {
          initialSettled = true;
          disposed = true;
          rejectInitial(new Error("KuCoin WebSocket closed before subscription"));
          return;
        }
        scheduleReconnect();
      };

      if (isReconnect) {
        if (stableTimer !== null) clearTimeout(stableTimer);
        stableTimer = null;
      }
    };

    void openSocket(false);
    return initialConnection;
  }
}
