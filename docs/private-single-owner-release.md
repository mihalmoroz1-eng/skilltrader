# Private single-owner release — authentication and access model

Status: approved product direction, implementation review in progress  
Branch: `feature/market-data-intelligence`  
Decision date: 2026-11-29

## Product boundary

The first hosted release is a private console for one owner. It is not a public SaaS beta and does not accept self-service registrations or invitations.

- Exactly one configured administrator identity is allowed.
- No public registration, user creation, invitation, or role-management UI.
- No anonymous access to trading workspace data, PAPER accounts, signals, research history, or operational metrics.
- Public exchange market-data providers remain read-only. This does not make the private dashboard public.
- DEMO/PAPER only. No exchange trading credentials, private exchange account endpoints, LIVE execution, or real orders.

## Existing implementation verified in the working branch

- `auth.login` is a public tRPC mutation that accepts email/password and verifies them against `SKILL_TRADER_ADMIN_EMAIL` and `SKILL_TRADER_ADMIN_PASSWORD_HASH`.
- Password verification uses scrypt and timing-safe comparison.
- A dedicated `AUTH_SESSION_SECRET` of at least 32 characters signs administrator sessions. Production does not fall back to the legacy Manus JWT secret for admin sessions.
- Administrator sessions are limited by `ADMIN_SESSION_TTL_MS` (12 hours).
- Administrator login attempts use one MySQL-backed account-wide bucket shared across all app instances: 60 attempts per 15-minute window. No IP or email is stored in this limiter. Other feature/API quotas remain process-local.
- The session cookie is HttpOnly, Secure and SameSite=None; tRPC mutations are guarded by same-origin / Fetch Metadata checks.
- `sdk.authenticateRequest` rejects sessions that do not have the admin role and whose email does not match the configured administrator email.
- `protectedProcedure` therefore represents the owner-only application boundary in this release. `/api/metrics` and the market SSE endpoint also authenticate.
- There is no separate general-user registration route in the inspected application router.

## Known limitations — do not describe these as solved

- The current session user is assembled from the signed session and uses synthetic database ID `-1`; it is not a durable user row.
- Login throttling is process-local. It is suitable only for a controlled single-instance staging deployment; it is not a distributed brute-force defense.
- No MFA, recovery flow, password-change UI, session inventory/revocation UI, or administrator audit console was verified.
- Cookie `SameSite=None` is retained for the existing hosted preview frame. A final first-party domain deployment must re-evaluate cookie policy and exact-origin CORS against the actual browser and Android WebView origins.
- The current auth path has no independently verified staging-host test yet.

## Required hardening before private hosted beta

1. Add automated route-level tests proving anonymous and non-admin sessions cannot read or mutate protected workspace, PAPER, signal, historical-data, metrics, or SSE resources. (Caller-level coverage added; deployed HTTP penetration testing remains open.)
2. Add explicit tests for the one-owner invariant: wrong email, wrong password, missing/short session secret, expired token, altered role, and mismatched configured owner are rejected.
3. Ensure logout clears the exact cookie attributes used at login and revokes the current server-side session; caller-level logout/replay tests are now in place.
4. Add a documented secure password-hash generation and rotation procedure. Never store the plaintext password in GitHub, app settings exposed to the client, logs, or repository files.
5. Add an owner-only session revocation strategy. (Implemented with the `admin_sessions` MySQL store and documented migration gate below.)
6. Reassess SameSite and CORS once the approved first-party host is known. Permit only the exact required origin(s); never use wildcard CORS with credentials.
7. Keep deployment to one instance until login throttling and all other in-memory quotas are moved to a shared store or protected by an equivalent verified platform-level limit.
8. Verify the login, session expiry, logout and denied-access cases on the actual staging URL before connecting an online Android client.

## Release gates

- Hosting provider, region, hostname and budget require separate owner approval.
- A staging database and migration run require separate approval; do not apply migrations to an unknown or production database.
- API deployment requires separate approval.
- Online Android build and device validation are separate gates.
- Production publication, multi-user registration and LIVE trading are out of scope for this first release.

## Explicit non-actions

No credentials were created or changed. No secrets were read from a deployment environment. No hosting or database was provisioned. No migration, deployment, merge, or trading action was performed.


## Route-surface review — 2026-11-29

A source review of the current branch confirmed the following route boundary:

- The only public tRPC procedures in the application router are `auth.me`, `auth.login`, `auth.logout`, and `system.health`. `auth.me` returns the optional authenticated user (or null); login is the intended public credential exchange; logout revokes the current administrator session in the database and clears the browser cookie. `system.health` returns a constant health flag.
- `system.notifyOwner` uses `adminProcedure`; all inspected workspace, market, research, historical-data, backtesting, signal and PAPER procedures use `protectedProcedure`.
- The request context calls `sdk.authenticateRequest`; for ordinary application paths it rejects missing, non-admin, or wrong-owner sessions before populating `ctx.user`. Therefore the public procedure list above does not expose workspace or PAPER data.
- `/api/metrics` and `/api/market-stream` independently authenticate through the same SDK boundary. `/api/health` is intentionally public and returns only liveness; `/api/ready` returns only a readiness status and does not expose database errors.
- The global same-origin mutation guard is installed before the tRPC middleware, so it also covers public login and logout mutations. Cookie creation and clearing both use the same `getSessionCookieOptions` helper (HttpOnly, Secure, path=/, SameSite=None).

This is a source-level review, not a deployed-host penetration test. Initial route-level tests covered anonymous denial for `paper.portfolio` and `paper.sync`; later tests expanded anonymous denial across the protected feature routers and added logout/revocation coverage. Cookie SameSite=None remains a preview compatibility choice and must be reconsidered for the approved first-party hostname.


## Route-level regression tests and CI — 2026-11-29

Added `server/routers.auth-access.test.ts` with focused caller-level tests for anonymous `auth.me`, denial of anonymous `paper.portfolio` and `paper.sync`, and logout cookie clearing using the configured cookie attributes. That initial coverage was expanded in the later section below to include the protected feature-router calls and server-side session revocation.

The tests and current branch HEAD `76670f53f9e6413ac7670cd8cbe0ed8333f5baa6` passed GitHub Actions: CI on Node 22 and Node 24, Secret Scanning, Docker Image Smoke, and Android Offline Demo APK. The Android workflow produced artifact `skilltrader-android-offline-demo-178` (8,396,991 bytes; unexpired when checked). These are CI/build results only. They are not a physical-device test, live exchange connectivity test, deployed-host authentication test, or deployment approval.


## Expanded anonymous-access regression coverage — 2026-11-29

On HEAD `c47a9018f8b1c0b5c08096cfec343a68cfd4790d`, `server/routers.auth-access.test.ts` was expanded to assert that anonymous callers are rejected by:

- `researchAgent.analyze`
- `futuresIntelligence.analyze`
- `backtesting.run`
- `historicalData.candles`
- `marketData.candles`
- `marketIntelligence.analyze`
- `traderAssistant.chat`

A logout-followed-by-request test also verifies that a subsequent request without the cleared cookie is rejected by `sdk.authenticateRequest`. These are caller-level regression tests; they are not a deployed-host penetration test and do not exhaustively exercise every HTTP route or middleware combination.

**Session revocation status:** the stateless-token limitation described in the original review was addressed in the follow-up implementation documented below.

## CI and Android artifact — HEAD `c47a9018f8b1c0b5c08096cfec343a68cfd4790d`

GitHub Actions completed successfully for Node 22/24 CI, Secret Scanning, Docker Image Smoke, and Android Offline Demo APK. Android artifact: `skilltrader-android-offline-demo-183` (8,397,024 bytes; SHA-256 `fdf877add8aa44ce5f363f5e7bff6ae74af34086fba85068c50de58daa3e38d6`; expiry 2026-12-13). Workflow: https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46269698810 .

These results establish repository checks and offline APK packaging only. They do not establish physical-device installation, online Android functionality, live exchange connectivity, staging-host security, or production readiness.


## Persistent administrator session revocation — 2026-11-29

Implemented on branch HEAD `b0dbc65528daa6b72ff42d65e8bf496037cc716b`.

- New MySQL table: `admin_sessions`, keyed by random UUID JWT `jti`, with configured owner email, Unix-second expiry, optional revocation timestamp, and creation timestamp.
- `server/adminSessions.ts` provides the database-backed store. Database errors propagate; authentication checks fail closed.
- Admin login persists the session before returning the JWT. If persistence fails, login returns service unavailable and no token is issued.
- Every administrator authentication verifies the JWT and checks that its `jti` exists, is unexpired, and is not revoked. This works across server instances sharing the same database.
- Logout revokes the current server-side session and clears the browser cookie. If revocation storage is unavailable, the cookie is still cleared but the API reports service unavailable rather than claiming server-side logout succeeded.
- Legacy stateless administrator JWTs without a persisted `jti` are rejected. After rollout, the owner must sign in again.
- Regression tests cover revocation and replay rejection through a second SDK instance, legacy-token rejection, database failure/fail-closed behavior, login persistence failure, and logout error handling.

**Migration gate:** `drizzle/0006_admin_sessions.sql` is registered in the migration journal but has **not** been applied to any real database. Do not deploy the new authentication code to an online host until the migration is applied after a verified database backup. Required runtime configuration includes `DATABASE_URL` and a dedicated `AUTH_SESSION_SECRET` of at least 32 characters. The administrator login limiter is now MySQL-backed, but migration `0007_admin_login_attempts.sql` is not applied. Other feature/API quotas remain process-local and still need a separate shared-store design before multi-instance scaling.

## CI evidence — HEAD `b0dbc65528daa6b72ff42d65e8bf496037cc716b`

GitHub Actions passed on Node 22 and Node 24: type checks, production builds, 78 test files / 482 tests on both versions, and Node 24 V8 coverage. Docker Image Smoke and Secret Scanning passed. Android Offline Demo APK artifact: `skilltrader-android-offline-demo-222` (8,396,903 bytes; SHA-256 `47cbc594e8130493902fe412e7f4ae92294332c881b07e31c6a387f7375a352f`; expires 2026-12-13). Workflow: https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46270874410 .

The APK is still an offline demo. CI does not establish a physical-device test, live exchange connectivity, staging-host penetration test, or Production readiness.


## Shared administrator login limiter — 2026-11-29

Implemented on branch HEAD `1d5c134c6c87d988ed1202132da959a4a195108d`.

- The previous process-local administrator-account limiter was removed.
- The configured single owner now has one account-wide budget of 60 login attempts per 15-minute window, shared by every application instance through MySQL.
- A single fixed bucket key bounds storage to one row. The table stores only the bucket key, attempt counter, and timestamps; it does not store raw IP addresses or email addresses.
- MySQL `INSERT ... ON DUPLICATE KEY UPDATE` increments the counter atomically. Concurrent requests and multiple application instances share the same budget. The counter is capped at 61 to avoid unbounded growth.
- A successful login resets the account bucket. Exhaustion returns HTTP/tRPC 429. Database unavailability returns 503 and fails closed.
- Tests cover shared state across two independent limiter instances, expiry, reset after success, and storage failure propagation.

**Migration gate:** `drizzle/0007_admin_login_attempts.sql` is registered in the migration journal but has **not** been applied to any real database. Apply it only after a verified backup and explicit approval. Administrator login attempts are now shared; other feature/API quotas in the project remain process-local and must be addressed separately before horizontal scaling.

## CI evidence — HEAD `1d5c134c6c87d988ed1202132da959a4a195108d`

Node 22 and Node 24 type checks, tests, Node 24 V8 coverage, and production builds passed. Docker Image Smoke and Secret Scanning passed. Android Offline Demo APK was still building when this section was written; its completion must be verified separately. CI: https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46271731098 .

The APK remains an offline demo, not an online client. CI does not establish a physical-device test, real MySQL migration execution, staging-host security, live exchange connectivity, or Production readiness.
