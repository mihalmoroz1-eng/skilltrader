# Backend and staging readiness audit — 2026-11-29

Branch: `feature/market-data-intelligence`

This is a repository inspection, not a deployment or live-system test. Findings below are limited to the code, migration files, CI results and repository metadata inspected on this branch.

## Verified green

- GitHub Actions on commit `b2c02ede76cb025b10c872a6c9a412e90840f925`: CI on Node 22 and Node 24, Docker Image Smoke, Secret Scanning, and Android Offline Demo APK all completed successfully.
- Docker smoke job builds and starts the production container and checks `/api/health`.
- The production image uses Node 22, pnpm 10.18.0, builds the Express/Vite application and listens on `PORT` (default 3000).
- The public health route returns a process-level `{ status: "ok" }` response.
- The admin metrics route requires an authenticated administrator and does not expose metrics through the public health route.
- Market streaming is authenticated and same-origin; exchange adapters are public read-only market-data clients. CI uses fake sockets and HTTP tests, not real exchange connections.
- The current Android artifact is an offline demo build; its manifest is expected to omit INTERNET permission. It is not an online APK.

## Production blockers and limitations

### 1. Database is not provisioned or verified

- The application uses Drizzle ORM with the MySQL2 driver.
- `DATABASE_URL` is optional at application startup; database access is created lazily. Without it, persistence-backed PAPER and historical-data operations cannot work.
- The migration journal registers migrations `0000` through `0005`, including PAPER execution and market-data provenance.
- Repository notes state that migrations `0004` and `0005` have not been applied to a real database. No live database migration or schema verification was performed in this audit.
- `/api/health` remains a process liveness check. A separate `/api/ready` endpoint now runs a bounded `SELECT 1` database probe and returns only `ready` or `not_ready`; it returns 503 when the DB is missing/unavailable and does not expose driver errors. This code has CI tests pending on the current branch head; it has not yet been verified against a real staging database.

**Gate:** select an approved staging database, provision it, back it up, apply migrations in staging, then verify table/index definitions and transactional PAPER tests against that database. Do not run migrations against an unapproved or production database.

### 2. Authentication is currently administrator-centric

- The exposed `auth.login` mutation verifies the configured administrator email/password and issues a short-lived admin session.
- The inspected request-authentication path requires the session to have the admin role and match `SKILL_TRADER_ADMIN_EMAIL`.
- Manus OAuth helper methods and configuration exist, but the inspected application login route does not establish a general end-user registration/login flow.
- User identity is currently represented by session data; the inspected session-user builder uses a synthetic ID rather than loading a durable user row for each request.

**Gate:** decide whether the first hosted release is a single-owner private console or a multi-user product. For multi-user access, implement and test a real user identity lifecycle, persisted roles, account recovery and authorization boundaries before opening public registration.

### 3. Multi-instance deployment is not ready

- Admin login throttling, AI request quotas and market-data request limits use in-memory registries.
- These limits are per process and do not provide a shared quota across multiple application instances.
- Existing TODO notes explicitly restrict this architecture to a closed single-instance prototype until shared identity and distributed rate limiting are implemented.

**Gate:** keep staging to one controlled instance, or add a shared limiter/store and test concurrent requests across instances before scaling.

### 4. Platform dependencies must be decided

The inspected configuration references these server-side settings:

- `AUTH_SESSION_SECRET` — dedicated admin session signing key; at least 32 characters.
- `SKILL_TRADER_ADMIN_EMAIL` and `SKILL_TRADER_ADMIN_PASSWORD_HASH` — administrator login.
- `DATABASE_URL` — MySQL database.
- `MANUS_PROJECT_ID`, `MANUS_OAUTH_API_URL`, `MANUS_JWT_SECRET` — platform identity/OAuth and scheduled-task compatibility.
- `MANUS_API_URL` and `MANUS_API_KEY` — server-side AI gateway used by the LLM client.

No secrets or values are recorded in this document. The repository has no verified independent replacement for the Manus OAuth/AI platform dependencies. The hosting decision must account for these dependencies or replace them deliberately.

### 5. Monitoring and real-world connectivity remain unverified

- `/api/metrics` is protected and exposes process/request metrics, but there is no complete admin monitoring UI or alerting workflow.
- Public exchange WebSocket adapters have automated fake-socket tests; actual network reachability, handshake, first candle, reconnect and REST recovery have not been tested from an approved staging host.
- No physical Android device/emulator smoke test has been recorded.

## Required order before a hosted beta

1. Decide private single-owner staging versus multi-user beta.
2. Select a hosting provider and region; confirm outbound WebSocket support, persistent environment variables, logs, health checks and affordable operating limits.
3. Select and provision a MySQL-compatible staging database; back up and apply migrations there.
4. Configure secrets through the host's secret manager; never commit `.env` files or credentials.
5. Verify administrator login and session rotation/expiry on the hosted staging URL.
6. Verify database-backed PAPER initialization, signal review, open/close, concurrency conflicts and audit history.
7. Run read-only exchange smoke tests and record provider, symbol, interval, handshake, first candle, reconnect and recovery results.
8. Test the online Android build only after API, CORS, authentication and privacy gates pass; retain the offline APK as a separate artifact.
9. Add distributed quotas/identity before multi-instance or public multi-user launch.
10. Keep production deployment and any live trading capability behind separate explicit approvals.

## Explicitly not done

- No hosting provider selected or paid service activated.
- No database provisioned and no migration applied to a real database.
- No Production deployment.
- No live exchange trading endpoint, exchange trading key or real order.
- No merge to `main`.
- No claim that the current offline APK is an online trading application.
