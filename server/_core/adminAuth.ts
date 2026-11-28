import { scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { ENV } from "./env";

const scrypt = promisify(scryptCallback);

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_MAX_TRACKED_KEYS = 10_000;

export type AdminLoginAttemptLimiterOptions = {
  windowMs?: number;
  maxAttempts?: number;
  maxTrackedKeys?: number;
  now?: () => number;
};

export function createAdminLoginAttemptLimiter(options: AdminLoginAttemptLimiterOptions = {}) {
  const windowMs = options.windowMs ?? LOGIN_WINDOW_MS;
  const maxAttempts = options.maxAttempts ?? LOGIN_MAX_ATTEMPTS;
  const maxTrackedKeys = options.maxTrackedKeys ?? LOGIN_MAX_TRACKED_KEYS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, { count: number; resetAt: number }>();

  if (!Number.isSafeInteger(windowMs) || windowMs < 1 ||
      !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 ||
      !Number.isSafeInteger(maxTrackedKeys) || maxTrackedKeys < 1) {
    throw new Error("Invalid admin login limiter configuration");
  }

  const prune = (time: number) => {
    for (const [key, entry] of entries) {
      if (entry.resetAt <= time) entries.delete(key);
    }
  };

  return {
    consume(rawKey: string): boolean {
      const key = rawKey.slice(0, 256) || "unknown";
      const time = now();
      const current = entries.get(key);

      if (current && current.resetAt > time) {
        if (current.count >= maxAttempts) return false;
        current.count += 1;
        return true;
      }

      if (entries.size >= maxTrackedKeys) {
        prune(time);
        // Preserve active lockouts. When the bounded store is full, reject new
        // keys rather than evicting an active limiter entry and enabling bypass.
        if (entries.size >= maxTrackedKeys) return false;
      }

      entries.set(key, { count: 1, resetAt: time + windowMs });
      return true;
    },
    reset(rawKey: string): void {
      entries.delete(rawKey.slice(0, 256) || "unknown");
    },
    get size(): number {
      return entries.size;
    },
  };
}

const adminLoginLimiter = createAdminLoginAttemptLimiter();
// The shared account bucket is deliberately higher than the per-IP bucket:
// distributed guesses are bounded without allowing one noisy client to lock
// the only administrator out after eight attempts.
const adminAccountLoginLimiter = createAdminLoginAttemptLimiter({
  maxAttempts: 60,
  maxTrackedKeys: 1,
});

export function consumeAdminLoginAttempt(key: string): boolean {
  return adminLoginLimiter.consume(key);
}

export function resetAdminLoginAttempts(key: string): void {
  adminLoginLimiter.reset(key);
}

export function consumeAdminAccountLoginAttempt(): boolean {
  return adminAccountLoginLimiter.consume("administrator-account");
}

export function resetAdminAccountLoginAttempts(): void {
  adminAccountLoginLimiter.reset("administrator-account");
}

export async function verifyAdminCredentials(email: string, password: string): Promise<boolean> {
  const expectedEmail = ENV.adminEmail.trim().toLowerCase();
  const suppliedEmail = email.trim().toLowerCase();
  const encoded = ENV.adminPasswordHash;
  if (!expectedEmail || !encoded || ENV.adminSessionSecret.length < 32 || suppliedEmail !== expectedEmail) return false;

  const [scheme, salt, expectedHex] = encoded.split("$");
  if (scheme !== "scrypt" || !salt || !expectedHex || !/^[a-f0-9]{128}$/i.test(expectedHex)) return false;

  try {
    const actual = (await scrypt(password, salt, 64)) as Buffer;
    const expected = Buffer.from(expectedHex, "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
