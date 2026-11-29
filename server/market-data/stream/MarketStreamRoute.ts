import type { Request, RequestHandler } from "express";
import type { MarketStreamClientRegistry } from "./MarketStreamClientRegistry";
import { MarketStreamSseSession } from "./MarketStreamSseSession";
import { isSameOriginMarketStreamAllowed, parseMarketStreamRequest } from "./MarketStreamHttp";
import type { MarketStreamEvent, MarketStreamKey, MarketStreamListener } from "./MarketStreamTypes";

type AuthenticatedMarketUser = { openId: string };
type MarketStreamManager = {
  subscribe(key: MarketStreamKey, listener: MarketStreamListener): Promise<() => void>;
};

export type MarketStreamRouteDependencies = {
  authenticate(request: Request): Promise<AuthenticatedMarketUser>;
  managers: ReadonlyMap<string, MarketStreamManager>;
  clients: MarketStreamClientRegistry;
  production: boolean;
  onProviderError?: (exchange: string) => void;
};

/**
 * Creates the cookie-authenticated, same-origin SSE endpoint. Keeping the
 * route dependencies injectable lets HTTP tests exercise the real Express
 * lifecycle without opening exchange sockets or requiring account secrets.
 */
export function createMarketStreamHandler(
  dependencies: MarketStreamRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const allowedOrigin = isSameOriginMarketStreamAllowed({
      origin: req.get("origin"),
      requestHost: req.get("host"),
      fetchSite: req.get("sec-fetch-site"),
      production: dependencies.production,
    });
    if (!allowedOrigin) {
      res.status(403).json({ error: "Cross-origin market stream rejected" });
      return;
    }

    let user: AuthenticatedMarketUser;
    try {
      user = await dependencies.authenticate(req);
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

    const releaseClient = dependencies.clients.acquire(user.openId);
    if (!releaseClient) {
      res.status(429).json({ error: "Market stream connection limit reached" });
      return;
    }

    let heartbeat: ReturnType<typeof setInterval> | null = null;
    const session = new MarketStreamSseSession(res, releaseClient, () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
    });

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-store, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    session.send(": connected\\n\\n");

    heartbeat = setInterval(() => {
      session.send(": keepalive\\n\\n");
    }, 20_000);

    const sendEvent = (event: MarketStreamEvent) => {
      session.send("event: " + event.eventType + "\\ndata: " + JSON.stringify(event) + "\\n\\n");
    };

    try {
      const manager = dependencies.managers.get(key.exchange);
      if (!manager) throw new Error("Market stream provider is unavailable");
      const stop = await manager.subscribe(key, sendEvent);
      session.setUnsubscribe(stop);
    } catch {
      if (!session.isClosed) {
        session.send("event: stream-error\\ndata: " + JSON.stringify({ message: "Market data stream is temporarily unavailable" }) + "\\n\\n");
        session.close();
        res.end();
      }
      (dependencies.onProviderError ?? ((exchange) => console.warn(JSON.stringify({
        event: "market_stream_unavailable",
        exchange,
      }))))(key.exchange);
    }
  };
}
