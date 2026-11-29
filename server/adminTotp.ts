import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

const TOTP_PERIOD_SECONDS = 30;
const TOTP_SECRET_BYTES = 20;
const TOTP_AAD = Buffer.from("skilltrader/admin-totp/v1", "utf8");
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type EncryptedTotpSecret = {
  ciphertext: string;
  nonce: string;
  authTag: string;
};

function assertTimestamp(timestampMs: number): void {
  if (!Number.isSafeInteger(timestampMs) || timestampMs < 0) {
    throw new Error("TOTP timestamp must be a non-negative safe integer");
  }
}

function assertDigits(digits: number): asserts digits is 6 | 8 {
  if (digits !== 6 && digits !== 8) {
    throw new Error("TOTP digits must be either 6 or 8");
  }
}

function assertEncryptionKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error("ADMIN_MFA_ENCRYPTION_KEY must contain exactly 32 bytes");
  }
}

export function encodeTotpSecret(bytes: Buffer): string {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new Error("TOTP secret bytes must not be empty");
  }

  let bits = 0;
  let value = 0;
  let encoded = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;

    while (bits >= 5) {
      encoded += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    encoded += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return encoded;
}

function decodeTotpSecret(secret: string): Buffer {
  const normalized = secret.replace(/=+$/u, "").toUpperCase();
  if (!normalized || !/^[A-Z2-7]+$/u.test(normalized)) {
    throw new Error("TOTP secret is not valid Base32");
  }

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const character of normalized) {
    const digit = BASE32_ALPHABET.indexOf(character);
    value = (value << 5) | digit;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
    throw new Error("TOTP secret has non-zero Base32 padding bits");
  }

  if (bytes.length < 16) {
    throw new Error("TOTP secret must contain at least 128 bits");
  }

  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeTotpSecret(randomBytes(TOTP_SECRET_BYTES));
}

export function generateTotpCode(
  secret: string,
  timestampMs: number,
  digits: 6 | 8 = 6,
): string {
  assertTimestamp(timestampMs);
  assertDigits(digits);

  const counter = BigInt(Math.floor(timestampMs / 1_000 / TOTP_PERIOD_SECONDS));
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(counter);

  const digest = createHmac("sha1", decodeTotpSecret(secret))
    .update(counterBuffer)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;
  const code = binary % (10 ** digits);

  return code.toString().padStart(digits, "0");
}

/**
 * Returns the matched time step, or null when the code is invalid/replayed.
 * Persist the returned step atomically before issuing an administrator session.
 */
export function verifyTotpCode(
  secret: string,
  code: string,
  timestampMs: number,
  options: { window?: number; lastAcceptedStep?: number } = {},
): number | null {
  assertTimestamp(timestampMs);

  const window = options.window ?? 1;
  if (!Number.isSafeInteger(window) || window < 0 || window > 2) {
    throw new Error("TOTP verification window must be between 0 and 2");
  }

  if (!/^\d{6}$/u.test(code)) {
    return null;
  }

  const currentStep = Math.floor(timestampMs / 1_000 / TOTP_PERIOD_SECONDS);
  const lastAcceptedStep = options.lastAcceptedStep ?? -1;

  if (!Number.isSafeInteger(lastAcceptedStep) || lastAcceptedStep < -1) {
    throw new Error("lastAcceptedStep must be a safe integer greater than or equal to -1");
  }

  const supplied = Buffer.from(code, "ascii");

  for (let offset = -window; offset <= window; offset += 1) {
    const matchedStep = currentStep + offset;
    if (matchedStep < 0 || matchedStep <= lastAcceptedStep) {
      continue;
    }

    const expected = Buffer.from(
      generateTotpCode(secret, matchedStep * TOTP_PERIOD_SECONDS * 1_000),
      "ascii",
    );

    if (timingSafeEqual(supplied, expected)) {
      return matchedStep;
    }
  }

  return null;
}

export function encryptTotpSecret(
  secret: string,
  encryptionKey: Buffer,
): EncryptedTotpSecret {
  assertEncryptionKey(encryptionKey);
  decodeTotpSecret(secret);

  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, nonce);
  cipher.setAAD(TOTP_AAD);

  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    nonce: nonce.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptTotpSecret(
  encrypted: EncryptedTotpSecret,
  encryptionKey: Buffer,
): string {
  assertEncryptionKey(encryptionKey);

  const ciphertext = Buffer.from(encrypted.ciphertext, "base64");
  const nonce = Buffer.from(encrypted.nonce, "base64");
  const authTag = Buffer.from(encrypted.authTag, "base64");

  if (nonce.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new Error("Encrypted TOTP secret has an invalid envelope");
  }

  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, nonce);
  decipher.setAAD(TOTP_AAD);
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");

  decodeTotpSecret(plaintext);
  return plaintext;
}

export function createTotpProvisioningUri(
  secret: string,
  accountName: string,
  issuer = "SkillTrader",
): string {
  decodeTotpSecret(secret);

  const normalizedAccount = accountName.trim();
  const normalizedIssuer = issuer.trim();
  if (!normalizedAccount || !normalizedIssuer || normalizedIssuer.length > 64) {
    throw new Error("TOTP account name and issuer are required");
  }

  const label = encodeURIComponent(`${normalizedIssuer}:${normalizedAccount}`);
  const query = new URLSearchParams({
    secret,
    issuer: normalizedIssuer,
    algorithm: "SHA1",
    digits: "6",
    period: String(TOTP_PERIOD_SECONDS),
  });

  return `otpauth://totp/${label}?${query.toString()}`;
}
