# SkillTrade application security review

**Review date:** 2026-12-02  
**Reviewed ref:** \`feature/neural-memory-integration\`  
**Scope:** static review of the checked-in server entrypoint, tRPC middleware, admin authentication, request guards, market-stream route, LLM prompt boundary, and PAPER persistence. No live requests, credential use, database access, deployment, or exploit attempts were performed.

## Executive summary

The inspected server has several useful security controls already in place: privileged tRPC procedures require an authenticated administrator, administrator JWTs use a dedicated signing secret and a revocable server-side session record, admin login can require TOTP MFA, cookie-authenticated mutations have a same-origin guard, request bodies are bounded, operational metrics require authentication, and market SSE connections are authenticated and capped per user.

This is a **static, partial review**, not a penetration test or a certification that the application is secure. The repository is a large application; every router, store, migration, provider, desktop bridge, and deployment configuration still needs review.

## Findings

### ST-API-01 — Administrator password attempt budget is comparatively permissive

- **Severity:** Medium (hardening recommendation)
- **Evidence:** \`server/adminLoginAttempts.ts\` configures \`LOGIN_WINDOW_MS = 15 minutes\` and \`LOGIN_MAX_ATTEMPTS = 60\`. The shared database bucket is a positive control because it is atomic and shared across instances, but it permits up to 60 password guesses in one window.
- **Impact:** A compromised or weak administrator password receives a relatively large online guessing budget.
- **Recommendation:** Reduce the allowed failed attempts (for example, start with 5–10 per 15 minutes), add progressive delay, and alert on repeated failures. Avoid permanent account lockout that could enable trivial denial of service. Preserve the shared atomic database-backed limiter and add tests for concurrent attempts and window reset.
- **Status:** Not changed in this review; requires a targeted test and owner-approved threshold.

### ST-API-02 — Security response headers are not visible in the inspected server bootstrap

- **Severity:** Low / informational pending deployment verification
- **Evidence:** \`server/_core/index.ts\` installs telemetry and body parsers, then routes and static serving. No security-header middleware is registered in this entrypoint.
- **Impact:** Depending on the reverse proxy and static host, browser protections such as Content-Security-Policy, frame restrictions, MIME sniffing protection, and Referrer-Policy may be absent.
- **Recommendation:** Verify headers on the actual deployed origin first. If absent, add a carefully tested header policy (prefer a restrictive CSP compatible with the app, \`X-Content-Type-Options: nosniff\`, \`Referrer-Policy\`, and an appropriate frame policy). Do not blindly add HSTS until HTTPS termination and domain ownership are confirmed.
- **Status:** Requires deployment/header evidence; no deployment was accessed.

### ST-API-03 — In-memory rate limits are not shared between application instances

- **Severity:** Low to Medium, deployment-dependent
- **Evidence:** \`server/market-data/services/MarketDataRateLimiter.ts\` stores request timestamps in a process-local \`Map\`; \`server/traderAssistant.ts\` also defines an in-memory rate limiter.
- **Impact:** Limits can be multiplied by running multiple server instances and reset on restart. This is not a bypass for the database-backed administrator login limiter, which is shared.
- **Recommendation:** If the app is deployed with more than one instance or needs durable quotas, move these limiters to a shared store (for example, the existing database) with atomic increments and bounded expiry. For a strictly single-instance deployment, document this limitation and retain capacity/cleanup tests.
- **Status:** Conditional; deployment topology not verified.

## Controls observed

| Area | Evidence observed | Review result |
|---|---|---|
| Admin authorization | \`server/_core/trpc.ts\`: \`adminProcedure\` checks \`ctx.user.role === 'admin'\` | Positive control |
| Session signing | \`server/_core/sdk.ts\`: dedicated admin session secret, HS256 allow-list, short TTL validation | Positive control |
| Session revocation | Admin JWT \`jti\` is checked against server-side session storage on each verification | Positive control |
| MFA | \`server/adminMfaStore.ts\`: TOTP secret encryption, challenge expiry/attempt bounds, recovery-code support | Positive control; full lifecycle review pending |
| CSRF boundary | \`server/_core/requestSecurity.ts\`: mutation Origin/Fetch Metadata checks | Positive control; browser integration tests still needed |
| Body size | \`server/_core/bodyParser.ts\`: JSON and URL-encoded body limit is 128 KiB | Positive control |
| Metrics | \`/api/metrics\` calls \`sdk.authenticateRequest\` and uses \`Cache-Control: no-store\` | Positive control |
| Readiness | \`server/_core/readiness.ts\` returns bounded status without DB error details | Positive control |
| Market stream | \`server/market-data/stream/MarketStreamRoute.ts\`: origin check, authentication, request validation, per-user connection cap | Positive control; cap is process-local |
| AI prompt boundary | \`server/traderAssistant.ts\`: explicit untrusted-history handling, strict JSON stages, server-built response | Positive control; adversarial regression suite needed |
| PAPER ownership | Router passes authenticated \`ctx.user.openId\` into store/service operations | Positive pattern; all store query predicates still need exhaustive review |

## Required follow-up audit

1. Enumerate every public, protected, and admin tRPC procedure; verify that public procedures expose no private data or state-changing capability without an explicit guard.
2. Trace every PAPER read/update/delete query to prove ownership scoping by authenticated \`openId\`; test cross-owner IDs with isolated fixtures.
3. Review all Zod input schemas for strict objects, bounds, enums, and rejection of unknown fields.
4. Review every file import/export, desktop IPC bridge, scheduled route, webhook, and static-serving rule.
5. Verify production response headers, HTTPS termination, cookie behavior, and exact origins using an authorized test environment.
6. Add regression tests for IDOR, role escalation, price/payment tampering, negative quantities, discount abuse, prompt injection, XSS sinks, upload traversal, and dotfile access.
7. Run dependency and secret scanning in CI; rotate any credential confirmed to have been committed.

## Safety boundary

This review is read-only. No third-party target was tested. No secrets were copied or printed. No production data was accessed. No merge to \`main\`, deployment, exchange credential setup, or LIVE trading was performed.
