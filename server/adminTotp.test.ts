import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createTotpProvisioningUri,
  decryptTotpSecret,
  encodeTotpSecret,
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from "./adminTotp";

const RFC_SECRET = encodeTotpSecret(Buffer.from("12345678901234567890", "ascii"));

describe("administrator TOTP primitives", () => {
  it("matches RFC 6238 SHA-1 test vectors", () => {
    const vectors: Array<[number, string]> = [
      [59, "94287082"],
      [1_111_111_109, "07081804"],
      [1_111_111_111, "14050471"],
      [1_234_567_890, "89005924"],
      [2_000_000_000, "69279037"],
      [20_000_000_000, "65353130"],
    ];

    for (const [timestampSeconds, expected] of vectors) {
      expect(generateTotpCode(RFC_SECRET, timestampSeconds * 1_000, 8)).toBe(expected);
    }
  });

  it("matches the RFC 6238 six-digit SHA-1 vectors used by authenticator apps", () => {
    const vectors: Array<[number, string]> = [
      [59, "287082"],
      [1_111_111_109, "081804"],
      [1_111_111_111, "050471"],
      [1_234_567_890, "005924"],
      [2_000_000_000, "279037"],
      [20_000_000_000, "353130"],
    ];

    for (const [timestampSeconds, expected] of vectors) {
      expect(generateTotpCode(RFC_SECRET, timestampSeconds * 1_000)).toBe(expected);
    }
  });

  it("generates a 160-bit Base32 secret", () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/u);
  });

  it("accepts current and adjacent time steps but rejects invalid and replayed codes", () => {
    const secret = generateTotpSecret();
    const timestamp = 1_800_000_000_000;
    const previousStep = Math.floor(timestamp / 30_000) - 1;
    const previousCode = generateTotpCode(secret, previousStep * 30_000);

    expect(verifyTotpCode(secret, previousCode, timestamp)).toBe(previousStep);
    expect(verifyTotpCode(secret, previousCode, timestamp, { lastAcceptedStep: previousStep })).toBeNull();

    const currentCode = generateTotpCode(secret, timestamp);
    expect(verifyTotpCode(secret, currentCode, timestamp)).toBe(Math.floor(timestamp / 30_000));
    expect(verifyTotpCode(secret, "abcdef", timestamp)).toBeNull();
    expect(verifyTotpCode(secret, "12345", timestamp)).toBeNull();
  });

  it("encrypts and decrypts a secret with AES-256-GCM", () => {
    const secret = generateTotpSecret();
    const key = randomBytes(32);
    const encrypted = encryptTotpSecret(secret, key);

    expect(decryptTotpSecret(encrypted, key)).toBe(secret);
    expect(() => decryptTotpSecret(encrypted, randomBytes(32))).toThrow();
  });

  it("rejects a tampered ciphertext and invalid key length", () => {
    const key = randomBytes(32);
    const encrypted = encryptTotpSecret(generateTotpSecret(), key);
    const ciphertext = Buffer.from(encrypted.ciphertext, "base64");
    ciphertext[0] ^= 1;
    const tampered = { ...encrypted, ciphertext: ciphertext.toString("base64") };

    expect(() => decryptTotpSecret(tampered, key)).toThrow();
    expect(() => encryptTotpSecret(generateTotpSecret(), Buffer.alloc(16))).toThrow();
  });

  it("builds a standards-compatible provisioning URI", () => {
    const secret = generateTotpSecret();
    const uri = createTotpProvisioningUri(secret, "owner@example.com");

    expect(uri).toContain("otpauth://totp/SkillTrader%3Aowner%40example.com?");
    expect(uri).toContain("algorithm=SHA1");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });

  it("rejects malformed secrets and timestamps", () => {
    expect(() => generateTotpCode("INVALID0", 0)).toThrow();
    expect(() => generateTotpCode(generateTotpSecret(), -1)).toThrow();
    expect(() => verifyTotpCode(generateTotpSecret(), "123456", 0, { window: 3 })).toThrow();
  });
});
