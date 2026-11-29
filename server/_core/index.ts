import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { installRequestBodyParsers } from "./bodyParser";
import { sameOriginMutationGuard } from "./requestSecurity";
import { createRequestMetricsRegistry } from "./telemetry";
import { sdk, type AuthenticatedUser } from "./sdk";
import { serveStatic, setupVite } from "./vite";
import { BinanceSpotWebSocketProvider } from "../market-data/stream/BinanceSpotWebSocketProvider";
import { OkxSpotWebSocketProvider } from "../market-data/stream/OkxSpotWebSocketProvider";
import { BybitSpotWebSocketProvider } from "../market-data/stream/BybitSpotWebSocketProvider";
import { KucoinSpotWebSocketProvider } from "../market-data/stream/KucoinSpotWebSocketProvider";
import { MarketSubscriptionManager } from "../market-data/stream/MarketSubscriptionManager";
import type { MarketStreamEvent } from "../market-data/stream/MarketStreamTypes";
import { isSameOriginMarketStreamAllowed, parseMarketStreamRequest } from "../market-data/stream/MarketStreamHttp";

const requestMetrics = createRequestMetricsRegistry();
const marketStreamManagers = new Map<string, MarketSubscriptionManager>([
  ["binance", new MarketSubscriptionManager(new BinanceSpotWebSocketProvider(), {
    maxActiveKeys: 20,
    maxSubscribersPerKey: 100,
  })],
  ["okx", new MarketSubscriptionManager(new OkxSpotWebSocketProvider(), {
    maxActiveKeys: 20,
    maxSubscribersPerKey: 100,
  })],
  ["bybit", new MarketSubscriptionManager(new BybitSpotWebSocketProvider(), {
    maxActiveKeys: 20,
    maxSubscribersPerKey: 100,
  })],
  ["kucoin", new MarketSubscriptionManager(new KucoinSpotWebSocketProvider(), {
    maxActiveKeys: 20,
    maxSubscribersPerKey: 100,
  })],
]);
const activeMarketStreamClients = new Map<string, number>();
const MAX_MARKET_STREAMS_PER_USER = 5;

function requestTelemetry(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();

  res.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    requestMetrics.observe(req.method, res.statusCode, durationMs);
    const record = {
      timestamp: new Date().toISOString(),
      event: "http_request",
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(res.statusCode >= 500 ? { rssBytes: process.memoryUsage().rss } : {}),
    };
    const line = JSON.stringify(record);
    if (res.statusCode >= 500) console.error(line);
    else if (res.statusCode >= 400) console.warn(line);
    else console.info(line);
  });

  next();
}

async function startServer() {
  const app = express();
  const server = createServer(app);

  // Emit structured request latency/traffic/error records without logging
  // request bodies, query strings, cookies, authorization headers or IPs.
  app.use(requestTelemetry);
  installRequestBodyParsers(app);

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  // Operational metrics are restricted to the configured administrator.
  // Never publish telemetry or infrastructure details on the public health route.
  app.get("/api/metrics", async (req, res) => {
    try {
      await sdk.authenticateRequest(req);
    } catch {
      res.status(401).json({ status: "unauthorized" });
      return;
    }

    const memory = process.memoryUsage();
    const snapshot = {
      uptimeSeconds: process.uptime(),
      rssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
    };
    res.status(200);
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.send(requestMetrics.render(snapshot));
  });

  // Authenticated, same-origin Server-Sent Events for public Binance, OKX, Bybit and KuCoin Spot candles.
  // The upstream socket is shared across subscribers and never uses exchange credentials.
  app.get("/api/market-stream", async (req, res) => {
    const allowedOrigin = isSameOriginMarketStreamAllowed({
      origin: req.get("origin"),
      requestHost: req.get("host"),
      fetchSite: req.get("sec-fetch-site"),
      production: process.env.NODE_ENV === "production",
    });
    if (!allowedOrigin) {
      res.status(403).json({ error: "Cross-origin market stream rejected" });
      return;
    }

    let user: AuthenticatedUser;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const key = parseMarketStreamRequest({
      exchange: typeof req.query.exchange === "string" ? req.query.exchange : null,
      symbol: typeof req.query.symbol === "string" ? req.query.symbol : null,
      interval: typeof req.query.interval === "string" ? req.query.interval : null,
    });
    if (!key) {
      res.status(400).json({ error: "Unsupported market stream request" });
      return;
    }

    const currentCount = activeMarketStreamClients.get(user.openId) ?? 0;
    if (currentCount >= MAX_MARKET_STREAMS_PER_USER) {
      res.status(429).json({ error: "Market stream connection limit reached" });
      return;
    }
    activeMarketStreamClients.set(user.openId, currentCount + 1);

    let closed = false;
    let unsubscribe: (() => void) | null = null;
    const releaseClient = () => {
      const count = activeMarketStreamClients.get(user.openId) ?? 0;
      if (count <= 1) activeMarketStreamClients.delete(user.openId);
      else activeMarketStreamClients.set(user.openId, count - 1);
    };
    const closeStream = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribe = null;
      releaseClient();
    };

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    res.write(": connected\n\n");

    const sendEvent = (event: MarketStreamEvent) => {
      if (closed) return;
      if (res.writableLength > 256 * 1024) {
        closeStream();
        res.end();
        return;
      }
      res.write(`event: ${event.eventType}\ndata: ${JSON.stringify(event)}\n\n`);
    };

    const heartbeat = setInterval(() => {
      if (closed) return;
      if (res.writableLength > 256 * 1024) {
        closeStream();
        res.end();
        return;
      }
      res.write(": keepalive\n\n");
    }, 20_000);

    res.once("close", closeStream);
    res.once("finish", closeStream);

    try {
      const manager = marketStreamManagers.get(key.exchange);
      if (!manager) throw new Error("Market stream provider is unavailable");
      const stop = await manager.subscribe(key, sendEvent);
      if (closed) {
        stop();
        return;
      }
      unsubscribe = stop;
    } catch {
      if (!closed) {
        res.write("event: stream-error\ndata: {\"message\":\"Market data stream is temporarily unavailable\"}\n\n");
        closeStream();
        res.end();
      }
      console.warn(JSON.stringify({ event: "market_stream_unavailable", exchange: key.exchange }));
    }
  });

  // Browser mutations must originate from this exact HTTPS origin. Read-only
  // GET/HEAD requests remain usable by external clients.
  app.use("/api/trpc", sameOriginMutationGuard);
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.once("close", () => { void Promise.all([...marketStreamManagers.values()].map(manager => manager.closeAll())); });
  server.on("error", error => {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      event: "server_error",
      message: error.message,
    }));
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () => console.info(JSON.stringify({
    timestamp: new Date().toISOString(),
    event: "server_started",
    port,
    nodeVersion: process.version,
  })));
}

startServer().catch(error => {
  console.error(JSON.stringify({
    timestamp: new Date().toISOString(),
    event: "server_start_failed",
    errorName: error instanceof Error ? error.name : "unknown",
  }));
  process.exit(1);
});
