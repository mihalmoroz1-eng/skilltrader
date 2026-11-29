# Market data streaming architecture

Status: implemented on the working branch feature/market-data-intelligence. The current implementation is validated by GitHub Actions, but has not been deployed to Production. The Android demo remains offline.


## Implemented state — 2026-11-29

The initial design has been implemented in the working branch:

- Shared event types and MarketSubscriptionManager fan out one upstream subscription per normalized exchange/symbol/interval key. Limits are 20 active keys and 100 subscribers per key per exchange manager.
- The authenticated same-origin SSE endpoint is GET /api/market-stream. It validates the session, exact same-origin request, exchange/symbol/interval, limits each user to five stream clients, sends keepalives, applies an outbound-buffer bound, and unsubscribes on close.
- Public Spot candle adapters are implemented for Binance, OKX, Bybit and KuCoin. The client starts from the authenticated REST snapshot and consumes SSE updates for supported exchange/timeframe combinations. On a gap it marks the stream degraded and requests REST recovery. Non-supported combinations continue using REST polling.
- Binance and OKX use their public candle channels. Bybit uses the V5 Spot kline topic, subscription acknowledgement, JSON ping/pong, and bounded reconnect. KuCoin Classic Spot requests a public token from POST https://api.kucoin.com/api/v1/bullet-public, uses the returned dynamic WebSocket endpoint, waits for welcome and ack, follows the server-provided heartbeat settings, and obtains a fresh token on reconnect. Its connection is proactively rotated before the documented 24-hour token/connection limit.
- KuCoin Classic Spot WebSocket candles are enabled only for documented intervals: 1m, 3m, 15m, 30m, 1h, 2h, 4h, 6h, 8h, 12h, 1d and 1w. Unsupported intervals (including 5m, 3d and 1M) remain on the REST path. KuCoin candle pushes do not include a final/confirm flag; the adapter determines finality from the candle close time and does not invent trade counts.
- Provider tests use injected fake sockets and token responses to cover normalization, subscribe acknowledgements, heartbeat, reconnect, token refresh, unsupported intervals, and connection timeouts. CI is not a live connectivity test against the exchanges.

Validation on code commit 15f90373afded35a9a5eb93be1a35564f3f9e930: GitHub Actions passed on Node 22 and Node 24, Docker Image Smoke passed, Secret Scanning passed, and the Android Offline Demo APK build/manifest verification passed. APK artifact: skilltrader-android-offline-demo-89 (8,396,955 bytes; expires 2026-12-13).

Still not completed: live upstream smoke tests in an approved staging environment, Android device testing, hosting approval, or Production deployment. The android-demo build remains network-disabled and retains no Android INTERNET permission.

## Goals

Replace the live market panel's 30-second REST polling with a read-only streaming path while preserving the existing REST candle history endpoint as the initial snapshot and recovery source.

Supported public Spot venues:
- Binance
- OKX
- Bybit
- KuCoin

The offline Android demo remains fully offline. No exchange trading credentials, order endpoints, account endpoints, or order placement are part of this design.

## Proposed data flow

1. The client requests an initial validated candle snapshot through the existing authenticated tRPC market-data query.
2. The client opens one same-origin authenticated application stream for the selected exchange, symbol, and interval.
3. A server-side subscription manager maintains at most one upstream exchange subscription per normalized key and fans out normalized events to authorized clients.
4. Provider adapters translate venue-specific public messages into the shared event contract. Venue-specific parsing, ping/pong, subscription acknowledgements, and reconnect behavior stay inside each adapter.
5. The client applies updates only when the event key matches its active selection. On reconnect, gap detection, or stale data, it marks the stream degraded and requests a fresh REST snapshot before returning to live status.

Do not open one exchange connection per browser tab. Enforce bounded client counts, bounded active subscription keys, per-client message limits, and a global upstream connection budget.

## Normalized event contract

Every event includes:
- `schemaVersion`
- `exchange`, `symbol`, and `interval`
- `eventType`
- `sourceEventTime` when supplied by the venue
- `receivedAt` from the server
- `connectionGeneration` to reject messages from an obsolete socket

Initial event types:
- `snapshot`: authoritative recent candle window
- `candle`: current candle update, keyed by candle open time
- `heartbeat`: transport liveness only; it is not a market-price update
- `status`: connecting, live, reconnecting, degraded, or stopped
- `gap`: a sequence or candle-continuity gap was detected

Do not invent a venue sequence number. Preserve an upstream sequence/update identifier only when that venue actually supplies one. A server-generated revision counter may order locally emitted events but must not be presented as an exchange sequence.

## Gap detection and candle integrity

- For order-book or trade streams that expose sequence/update IDs, validate the venue's documented continuity rules and reject stale/out-of-order updates.
- For candle streams without a sequence ID, key updates by candle open time, replace the current candle idempotently, and detect missing intervals using the shared interval calendar.
- Handle monthly candles using calendar boundaries, not a fixed millisecond duration.
- Deduplicate repeated final candle messages.
- Never silently bridge a missing candle. Emit `gap`, mark data degraded, and refresh the affected time range through REST.
- Keep exchange source, source event time, server receive time, and candle close/finality distinct.

## Reconnect and stale-data policy

- Use bounded exponential backoff with jitter and a maximum delay; reset the backoff only after a stable live period.
- Re-authenticate and re-subscribe after reconnect; verify the venue's subscription acknowledgement before reporting live.
- Increment `connectionGeneration` on every new upstream connection and discard late messages from older generations.
- Send application heartbeats independently of candle updates so quiet markets and long intervals are not incorrectly treated as disconnected.
- Track transport freshness and market-data freshness separately.
- Stale thresholds must be provider/stream-specific and configurable. A heartbeat can prove the socket is alive while the market payload remains stale.
- On stale transition, stop presenting the last value as live, show its timestamp and source, and trigger REST recovery.
- If recovery fails, retain the last known snapshot with an explicit stale/degraded label; never fabricate a new price.

## Client behavior

The live panel should expose explicit states:
- REST snapshot loading
- connecting
- live
- reconnecting
- degraded / gap detected
- stale
- disconnected

The client must:
- close the prior subscription when exchange, symbol, interval, or page lifecycle changes;
- ignore events for an old selection or old connection generation;
- avoid overlapping recovery requests;
- preserve the last successful snapshot but visibly mark its age;
- fall back to REST polling only as a bounded recovery mode, not silently label polling as WebSocket live;
- keep the current offline APK behavior unchanged.

## Security and operations

- Authenticate the application stream using the existing approved session mechanism; validate the request Origin against an exact allow-list and reject cross-site handshakes.
- Do not put bearer tokens or session credentials in query strings.
- Enforce per-user connection/subscription quotas, maximum message size, handshake timeout, idle timeout, and bounded outbound buffers.
- Apply backpressure: drop obsolete intermediate candle updates when safe, but never drop a gap/status event without forcing a fresh snapshot.
- Do not log cookies, tokens, full request headers, or private user data.
- Expose aggregate connection, reconnect, stale, gap, and provider error metrics through the existing protected metrics route; do not use symbols or user IDs as unbounded metric labels.
- Keep the existing REST route as the authoritative history/recovery interface.

## Provider implementation sequence

1. Implement and test a shared stream event schema and subscription manager with a fake provider.
2. Add Binance Spot kline stream adapter and deterministic tests for updates, close/finality, ping/pong, reconnect, duplicates, and gaps.
3. Add OKX Spot, Bybit Spot, and KuCoin Spot adapters one at a time, following each venue's current official public-stream protocol and documented heartbeat/sequence semantics.
4. Add authenticated application streaming transport and integration tests for origin checks, auth rejection, client cleanup, backpressure, and reconnect.
5. Integrate the client state machine and prove REST recovery and stale UI behavior.
6. Only then consider device-level online testing, after the separate hosting/API approval gates are satisfied.

## Acceptance criteria

- No trading or account endpoints and no exchange API secrets.
- One upstream subscription per normalized key, within a tested global connection budget.
- Deterministic tests cover reconnect, stale transition, duplicate/out-of-order events, candle gaps, sequence gaps where supported, and REST recovery.
- The UI never labels cached or stale data as live.
- Offline Android APK remains without Android INTERNET permission and does not initialize the streaming client.
- Streaming implementation is not deployed or enabled in Production as part of this design task.
