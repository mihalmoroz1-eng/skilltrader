import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { installRequestBodyParsers } from "./bodyParser";
import { sameOriginMutationGuard } from "./requestSecurity";
import { isAdminAuthDemoMode } from "./adminAuthMode";
import { createRequestMetricsRegistry } from "./telemetry";
import { sdk, type AuthenticatedUser } from "./sdk";
import { serveStatic } from "./static";
import { BinanceSpotWebSocketProvider } from "../market-data/stream/BinanceSpotWebSocketProvider";
import { OkxSpotWebSocketProvider } from "../market-data/stream/OkxSpotWebSocketProvider";
import { BybitSpotWebSocketProvider } from "../market-data/stream/BybitSpotWebSocketProvider";
import { KucoinSpotWebSocketProvider } from "../market-data/stream/KucoinSpotWebSocketProvider";
import { MarketSubscriptionManager } from "../market-data/stream/MarketSubscriptionManager";
import { MarketStreamClientRegistry } from "../market-data/stream/MarketStreamClientRegistry";
import { createMarketStreamHandler } from "../market-data/stream/MarketStreamRoute";
import { checkDatabaseConnection } from "../db";
import { createReadinessHandler } from "./readiness";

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
const marketStreamClients = new MarketStreamClientRegistry(5);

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

  if (isAdminAuthDemoMode()) {
    console.warn(JSON.stringify({
      event: "admin_auth_demo_mode",
      timestamp: new Date().toISOString(),
      message:
        "DATABASE_URL is not configured: administrator sessions and login throttling are process-local and MFA is disabled. This mode is unavailable in production.",
    }));
  } else if (!process.env.DATABASE_URL) {
    console.error(JSON.stringify({
      event: "admin_auth_unavailable",
      timestamp: new Date().toISOString(),
      message:
        "DATABASE_URL is not configured in production: administrator login will fail closed until a database is provided.",
    }));
  }

  // Configure proxy trust only when the deployment explicitly declares its
  // trusted hop count. Never trust arbitrary X-Forwarded-For headers by default.
  const trustProxyHops = process.env.TRUST_PROXY_HOPS;
  if (trustProxyHops !== undefined) {
    const hopCount = Number(trustProxyHops);
    if (!Number.isInteger(hopCount) || hopCount < 1 || hopCount > 5) {
      throw new Error("TRUST_PROXY_HOPS must be an integer between 1 and 5");
    }
    app.set("trust proxy", hopCount);
  }

  // Baseline browser security headers. A strict CSP is intentionally deferred
  // until script/style/connect origins (including market WebSockets) are inventoried.
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    next();
  });

  // Emit structured request latency/traffic/error records without logging
  // request bodies, query strings, cookies, authorization headers or IPs.
  app.use(requestTelemetry);
  installRequestBodyParsers(app);

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/ready", createReadinessHandler({ checkDatabase: checkDatabaseConnection }));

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

  app.get("/api/market-stream", createMarketStreamHandler({
    authenticate: req => sdk.authenticateRequest(req),
    managers: marketStreamManagers,
    clients: marketStreamClients,
    production: process.env.NODE_ENV === "production",
  }));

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
    const { setupVite } = await import("./vite");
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
