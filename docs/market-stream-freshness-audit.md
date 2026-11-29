# Market stream freshness audit

Date: 2026-11-29
Branch: `feature/market-data-intelligence`
Scope: read-only streaming path; no production deployment or trading actions.

## Verified implementation

- Four public Spot WebSocket providers exist: Binance, OKX, Bybit and KuCoin.
- Providers implement venue-level heartbeat/reconnect behavior where required by their protocol.
- The server exposes authenticated same-origin SSE at `GET /api/market-stream`.
- SSE emits application events for provider status, candles and gaps. Its 20-second comment keepalive only keeps the HTTP stream alive.
- The client merges candle events into the REST snapshot and invokes REST recovery after a `gap`.
- The offline Android demo remains network-disabled.

## Confirmed freshness gap

The current client can set `streamStatus = "live"` when it receives a provider `status: live` or any valid candle. There is no client-side timer that expires market-data freshness when no candle payload arrives. The SSE keepalive is a transport comment and is not dispatched as a market-data event. Provider ping/pong proves transport responsiveness, not that a fresh market candle has arrived.

Consequently, a quiet or stalled upstream may leave the UI displaying `WEBSOCKET LIVE` indefinitely. This is not sufficient evidence that market data itself is fresh.

## Required correction

1. Track `lastMarketEventAt` separately from SSE transport activity. Update it only for a validated candle event (and, if later added, a provider-defined market-data heartbeat with explicit semantics).
2. Keep transport liveness separate: SSE connection open/keepalive and provider ping/pong must not refresh market-data freshness.
3. Derive a visible `stale` state from a configurable interval-aware threshold. Do not mark a market stale merely because no candle closed: use incoming candle updates as activity and account for provider/timeframe behavior.
4. On stale transition, stop showing `WEBSOCKET LIVE`, display the last market event time and source, mark data stale/degraded, and request a bounded REST snapshot recovery.
5. A successful REST recovery may restore a REST-current status, but must not claim WebSocket live until a new validated stream candle is received.
6. Ensure timers are cleaned up on exchange/symbol/interval changes, logout and component unmount. Avoid overlapping recovery requests.
7. Test quiet-market behavior, upstream socket alive but no candle messages, SSE reconnect without new candle, REST recovery success/failure, and late events from an old selection.

## Acceptance criteria

- Transport freshness and market-data freshness are distinct.
- Cached/stale values are never labeled `WEBSOCKET LIVE`.
- Last market event timestamp and source are visible in stale/degraded states.
- Recovery is bounded and cannot overlap.
- Tests use deterministic fake timers and do not call paid services or trading endpoints.

## Validation boundary

GitHub Actions fake-socket tests validate deterministic provider behavior; they do not prove live exchange connectivity. Live upstream tests remain blocked until an approved staging host exists. Android online testing, hosting approval and Production deployment remain separate gates.
