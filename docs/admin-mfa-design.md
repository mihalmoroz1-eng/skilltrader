# Owner MFA design — TOTP and recovery

Status: partially implemented in code; not yet accepted for release  
Branch: feature/market-data-intelligence  
Decision date: 2026-11-29


## Current implementation snapshot — 2026-11-29

Implemented on `feature/market-data-intelligence`:
- RFC 6238 HMAC-SHA1 TOTP generation and verification, 30-second steps, ±1 step tolerance, and monotonic replay-step protection.
- AES-256-GCM encryption of TOTP secrets using a dedicated Base64-encoded 32-byte `ADMIN_MFA_ENCRYPTION_KEY`.
- Database-backed MFA enrollment state and short-lived hashed login challenges (5-minute expiry, five failed attempts per challenge).
- A separate MySQL-backed MFA attempt bucket (10 attempts per 15-minute window) shared across application instances; it is independent from the password-login bucket and covers login verification, enrollment confirmation, and recovery-code regeneration.
- Password login requests a second factor after enrollment; only a verified TOTP or unused recovery code can complete that login.
- Admin session creation serializes against MFA activation in a MySQL transaction with a row lock; a password-only login that races enrollment is rejected or revoked before it can survive activation.
- Ten 128-bit recovery codes are generated after enrollment, stored as SHA-256 hashes, and consumed with an atomic update. Regeneration requires both the current password and a fresh, unused TOTP code.
- Login challenge verification now locks the challenge row and consumes the TOTP step or recovery code plus the challenge in one MySQL transaction. Failed attempts are incremented while holding the same challenge lock; a failed challenge deletion rolls back second-factor consumption.
- Owner UI supports manual secret/URI enrollment, TOTP confirmation, recovery-code generation, and a login second-factor screen.

Not yet complete:
- Local QR-code generation and automated browser/UI coverage.
- Secure MFA rotation and operator-assisted recovery procedures.
- Real-MySQL integration/concurrency tests for MFA activation/session creation, challenge consumption, expiry, TOTP replay, and recovery-code replay; browser/UI coverage. Source-level transaction logic is implemented, but concurrency safety is not accepted until exercised against the supported MySQL driver and engine.
- Staging verification and a verified database backup/restore procedure.

The new migrations are committed but **not applied**. Before enabling MFA in any hosted environment, configure `ADMIN_MFA_ENCRYPTION_KEY`, take and verify a restorable backup, apply the migrations only with explicit approval, then complete staging verification.

## Goal and scope

Add a second factor to the existing single-owner administrator login. The first hosted release remains one-owner only: no registration, invitations, additional users, or public beta. This design does not authorize hosting, database provisioning, migrations, deployment, online Android, or paid services.

## Authentication flow

1. Owner submits the configured email and password.
2. Server verifies the existing scrypt password hash and shared account-wide login throttle.
3. If MFA is enabled, server issues only a short-lived, narrowly scoped MFA challenge (not an application/admin session). Challenge lifetime: 5 minutes; one use; bound to the configured owner identity and stored server-side.
4. Owner submits a six-digit TOTP code. Server verifies RFC 6238 using HMAC-SHA1, 30-second time steps, and a small clock-skew window of current step ±1. A matched time step cannot be replayed.
5. Only after successful second-factor verification does the server create the existing database-backed admin session and set the HttpOnly cookie.
6. If MFA is not yet enrolled, first enrollment must use a separate short-lived setup state. It must not grant access to workspace, PAPER, metrics, or streaming routes. Enrollment becomes active only after the owner confirms a valid TOTP code.

Do not reuse the existing full admin JWT as an MFA challenge. Challenge state must be separate from admin_sessions and must never satisfy protectedProcedure or admin HTTP middleware.

## TOTP secret protection

- Generate at least 160 random bits using Node.js crypto.
- Encrypt the TOTP secret at rest with AES-256-GCM using a dedicated 32-byte ADMIN_MFA_ENCRYPTION_KEY, independent from AUTH_SESSION_SECRET.
- Store a fresh random 12-byte nonce and the authentication tag with the ciphertext. Authenticate a fixed application-purpose string as AAD.
- Never store the raw TOTP secret in plaintext in MySQL, logs, URLs, analytics, GitHub Actions artifacts, or client storage.
- Show the provisioning URI/QR only during enrollment; do not persist it in browser storage. The UI should also offer a one-time manual setup key.
- If the encryption key is missing or invalid, MFA enrollment and verification must fail closed; do not silently disable MFA.

## Recovery codes

- Generate 10 independent cryptographically random codes with at least 128 bits of entropy each.
- Display the codes exactly once after enrollment. Do not email them or store plaintext copies.
- Store only SHA-256 hashes of the high-entropy codes. A successful recovery-code use must atomically mark that code consumed before issuing an admin session.
- Do not provide an email-based reset or security-question bypass. Recovery requires one unused recovery code.
- If all recovery codes are lost, recovery is an explicit operator-assisted process: take a verified backup, stop the application, use a documented database maintenance procedure to clear MFA state, rotate the encryption key if compromise is suspected, and force a fresh enrollment. Never add a public reset endpoint.

## Persistence and migration

A dedicated migration should add one owner MFA record (owner email, encrypted secret, nonce, tag, enabled timestamp, last accepted TOTP step, created/updated timestamps) and a recovery-code table (hashed code, consumed timestamp, created timestamp). Enforce one active owner MFA record and unique recovery-code hashes. The schema must support atomic one-time consumption and replay prevention.

The migration must be registered in Drizzle and covered by schema/store tests. It must not be applied to a real database as part of code implementation. Application requires a separately approved staging database, verified backup/restore test, and explicit owner approval.

## Abuse controls and audit

- Use a separate shared MySQL-backed MFA verification budget (10 attempts per 15 minutes) in addition to the password-login throttle. It must cover TOTP, recovery-code, and enrollment-confirmation attempts, and fail closed when storage is unavailable.
- Apply generic authentication errors so the login UI does not disclose whether the password, TOTP, or recovery code was wrong.
- Log only event type, timestamp, and coarse outcome. Never log codes, recovery tokens, encrypted/plaintext secrets, or provisioning URIs.
- Ensure MFA challenges expire, are one-time, are invalidated on successful use, and cannot be used from a different owner identity.
- Add regression tests for wrong/expired/replayed challenges, TOTP clock skew boundaries, TOTP step replay, recovery-code single-use under concurrent requests, encryption-key failure, database failure, and assurance that challenge tokens cannot access protected routes.

## UI requirements

- Login screen: password step followed by a dedicated six-digit MFA prompt.
- Enrollment screen: setup key, QR code generated locally in the browser, confirmation field, and explicit warning to save recovery codes.
- Owner settings: MFA enabled/disabled status, regenerate recovery codes (requires current password + TOTP), and rotate MFA (requires current factor or recovery code).
- No session inventory UI is part of the MFA implementation; track it separately.
- Do not put TOTP/recovery values in query strings, localStorage, analytics, or application logs.

## Acceptance gates

- [ ] RFC 6238 test vectors pass.
- [ ] Encryption/decryption round-trip and tamper detection tests pass.
- [ ] Password-only login cannot obtain an admin session once MFA is enabled.
- [ ] MFA challenge is short-lived, one-time, owner-bound, and cannot authorize protected procedures.
- [ ] TOTP replay and recovery-code replay are rejected, including concurrent requests, verified against MySQL integration tests.
- [ ] Challenge lock + second-factor consumption transaction passes multi-connection concurrency tests against the supported MySQL engine.
- [ ] Shared MFA throttling works across application instances and fails closed.
- [ ] UI enrollment, login, recovery, rotation, and logout flows pass automated tests.
- [ ] CI passes on supported Node versions, secret scanning, Docker smoke, and offline Android build.
- [ ] Staging verification is performed only after separately approved hosting/database setup and migration approval.

## Explicit non-actions

No MFA secret, recovery code, or encryption key was generated. No environment secret was read or changed. No database was provisioned or migrated. No hosting, deployment, publication, merge, or trading action was performed.