/**
 * The administrator authentication demo mode exists only for local,
 * database-less runs. It must never be reachable in production: without a
 * database the login throttler, the session store and MFA would be
 * process-local, so production fails closed instead of silently weakening
 * authentication.
 */
export function isAdminAuthDemoMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return !env.DATABASE_URL && env.NODE_ENV !== "production";
}
