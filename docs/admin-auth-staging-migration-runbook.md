# Admin authentication migration runbook

Status: preparation only. No real database has been migrated. This runbook is for an explicitly approved, isolated staging database; it is not permission to change Production.

## Scope

The current branch adds two additive MySQL tables:

- `admin_sessions` from `drizzle/0006_admin_sessions.sql` — persistent administrator session state and server-side logout/revocation.
- `admin_login_attempts` from `drizzle/0007_admin_login_attempts.sql` — one shared owner-account login budget (60 attempts / 15 minutes).

The migration journal also contains earlier application migrations. `pnpm db:migrate` runs Drizzle migrations from the repository journal and may apply every migration that is still pending, not only 0006/0007.

## Preconditions

1. Confirm the target is an isolated staging database, not Production. Record the database host and schema name without copying credentials into tickets or logs.
2. Confirm the deployed code is the approved feature-branch commit and the repository checks are green.
3. Verify the migration history and identify every pending migration before running the command.
4. Take a consistent database backup and perform a restore test to a separate disposable database. A backup that has not been restore-tested is not a verified rollback point.
5. Confirm staging secrets are configured in the hosting secret manager: `DATABASE_URL`, `AUTH_SESSION_SECRET` (at least 32 characters), `SKILL_TRADER_ADMIN_EMAIL`, and `SKILL_TRADER_ADMIN_PASSWORD_HASH`. Never place secret values in this file, shell history, screenshots, or CI logs.
6. Confirm the owner understands that after deploying the database-backed session code, old stateless administrator JWTs are rejected and the owner must sign in again.

## Apply

Run only from the repository root with the staging environment explicitly selected:

```bash
pnpm db:migrate
```

The command requires `DATABASE_URL` and uses `drizzle.config.ts`. Do not run it with an ambiguous or Production environment. Save the migration output without secrets.

## Verify

1. Confirm the migration history records all expected migrations through `0007_admin_login_attempts`.
2. Confirm both `admin_sessions` and `admin_login_attempts` exist and their columns/indexes match `drizzle/schema.ts`.
3. Start the staging application and verify `GET /api/ready` returns ready.
4. With the owner’s approved staging credentials, test one successful login, a wrong-password attempt, session-protected route access, and logout.
5. Verify the login attempt row is created on failed login and cleared after a successful login. The table should contain only the fixed bucket key, count and timestamps; it must not contain IP or email fields.
6. Verify logout revokes the session row and that replaying the old cookie against a second application instance sharing the same database is rejected.
7. Verify that database unavailability causes login and protected authentication to fail closed. Do not simulate this against Production.

## Failure and rollback

- Stop the staging rollout if a migration or verification step fails. Do not continue to deploy the application.
- Preserve the database and migration logs; do not manually delete migration-history rows or drop the new tables.
- Restore the verified backup only if data/schema repair is required and after confirming the restore target. Otherwise keep the additive tables and roll back application code to the last tested compatible commit.
- The previous persistent-session implementation still requires `admin_sessions`; rolling back application code does not make it safe to drop that table.
- Re-run the complete staging verification after repair.

## Explicit non-actions

- No migration has been applied by this runbook.
- No database has been provisioned or selected.
- No Production deployment, merge to `main`, live exchange key, or trading action is authorized by this document.
