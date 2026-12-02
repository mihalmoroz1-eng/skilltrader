import { and, eq, gt, isNull, lt, lte, sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { adminMfa, adminMfaChallenges, adminMfaRecoveryCodes, adminSessions } from "../drizzle/schema";
import { getDb } from "./db";
import { isAdminAuthDemoMode } from "./_core/adminAuthMode";
import { ENV } from "./_core/env";
import {
  createTotpProvisioningUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  verifyTotpCode,
  type EncryptedTotpSecret,
} from "./adminTotp";

const ADMIN_MFA_ID = "owner";
const CHALLENGE_TTL_MS = 5 * 60_000;
const CHALLENGE_MAX_ATTEMPTS = 5;

export class AdminMfaAlreadyEnabledError extends Error {
  constructor() {
    super("MFA is already enabled; rotation requires a separate verified flow");
    this.name = "AdminMfaAlreadyEnabledError";
  }
}

function requireEncryptionKey(): Buffer {
  const encoded = ENV.adminMfaEncryptionKey;
  if (!/^[A-Za-z0-9+/]{43}=$/u.test(encoded)) {
    throw new Error("ADMIN_MFA_ENCRYPTION_KEY must be a Base64-encoded 32-byte key");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new Error("ADMIN_MFA_ENCRYPTION_KEY must be a canonical Base64-encoded 32-byte key");
  }
  return key;
}

type AdminMfaDatabase = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type AdminMfaDatabaseProvider = () => Promise<AdminMfaDatabase>;

async function requireDatabase(): Promise<AdminMfaDatabase> {
  const db = await getDb();
  if (!db) throw new Error("Administrator MFA database is unavailable");
  return db;
}

function hashChallenge(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export type AdminMfaStatus = {
  configured: boolean;
  enabled: boolean;
};

export type AdminMfaChallenge = {
  token: string;
  expiresAt: number;
};

export class AdminMfaStore {
  constructor(private readonly databaseProvider: AdminMfaDatabaseProvider = requireDatabase) {}
  async status(): Promise<AdminMfaStatus> {
    // Demo build: without a database there is nowhere to persist enrollment,
    // so MFA is reported as unavailable instead of blocking every login. This
    // exception is limited to non-production runs; production fails closed.
    if (isAdminAuthDemoMode()) return { configured: false, enabled: false };
    const db = await this.databaseProvider();
    const rows = await db.select({ enabled: adminMfa.enabled })
      .from(adminMfa)
      .where(eq(adminMfa.id, ADMIN_MFA_ID))
      .limit(1);
    const enabled = rows.length === 1 && rows[0].enabled === 1;
    return { configured: rows.length === 1, enabled };
  }

  async beginEnrollment(accountName: string, now = Date.now()) {
    const db = await this.databaseProvider();
    const existing = await db.select({ enabled: adminMfa.enabled })
      .from(adminMfa)
      .where(eq(adminMfa.id, ADMIN_MFA_ID))
      .limit(1);
    if (existing.length === 1 && existing[0].enabled === 1) {
      throw new AdminMfaAlreadyEnabledError();
    }

    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, requireEncryptionKey());
    await db.insert(adminMfa).values({
      id: ADMIN_MFA_ID,
      secretCiphertext: encrypted.ciphertext,
      secretNonce: encrypted.nonce,
      secretAuthTag: encrypted.authTag,
      enabled: 0,
      lastAcceptedStep: -1,
      createdAt: now,
      updatedAt: now,
    }).onDuplicateKeyUpdate({
      set: {
        secretCiphertext: sql`IF(${adminMfa.enabled} = 0, ${encrypted.ciphertext}, ${adminMfa.secretCiphertext})`,
        secretNonce: sql`IF(${adminMfa.enabled} = 0, ${encrypted.nonce}, ${adminMfa.secretNonce})`,
        secretAuthTag: sql`IF(${adminMfa.enabled} = 0, ${encrypted.authTag}, ${adminMfa.secretAuthTag})`,
        lastAcceptedStep: sql`IF(${adminMfa.enabled} = 0, -1, ${adminMfa.lastAcceptedStep})`,
        updatedAt: sql`IF(${adminMfa.enabled} = 0, ${now}, ${adminMfa.updatedAt})`,
      },
    });

    const current = await db.select({
      enabled: adminMfa.enabled,
      secretCiphertext: adminMfa.secretCiphertext,
    }).from(adminMfa).where(eq(adminMfa.id, ADMIN_MFA_ID)).limit(1);
    if (current.length !== 1 || current[0].enabled !== 0 ||
        current[0].secretCiphertext !== encrypted.ciphertext) {
      throw new AdminMfaAlreadyEnabledError();
    }

    return {
      secret,
      provisioningUri: createTotpProvisioningUri(secret, accountName),
    };
  }

  async confirmEnrollment(code: string, now = Date.now()): Promise<string[] | null> {
    const db = await this.databaseProvider();
    const rows = await db.select()
      .from(adminMfa)
      .where(eq(adminMfa.id, ADMIN_MFA_ID))
      .limit(1);
    if (rows.length !== 1 || rows[0].enabled !== 0) return null;

    const secret = decryptTotpSecret({
      ciphertext: rows[0].secretCiphertext,
      nonce: rows[0].secretNonce,
      authTag: rows[0].secretAuthTag,
    }, requireEncryptionKey());
    const step = verifyTotpCode(secret, code, now);
    if (step === null) return null;

    return db.transaction(async tx => {
      const result = await tx.update(adminMfa)
        .set({ enabled: 1, lastAcceptedStep: step, updatedAt: now })
        .where(and(
          eq(adminMfa.id, ADMIN_MFA_ID),
          eq(adminMfa.enabled, 0),
          eq(adminMfa.secretCiphertext, rows[0].secretCiphertext),
          eq(adminMfa.secretNonce, rows[0].secretNonce),
        ));
      const activated = Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
      if (!activated) return null;

      const codes = Array.from({ length: 10 }, () =>
        randomBytes(16).toString("hex").toUpperCase().match(/.{1,4}/gu)!.join("-"),
      );
      await tx.delete(adminMfaRecoveryCodes)
        .where(eq(adminMfaRecoveryCodes.ownerId, ADMIN_MFA_ID));
      await tx.insert(adminMfaRecoveryCodes).values(codes.map(code => ({
        codeHash: createHash("sha256").update(code.replace(/-/gu, ""), "utf8").digest("hex"),
        ownerId: ADMIN_MFA_ID,
        usedAt: null,
        createdAt: now,
      })));

      // Enabling MFA invalidates every pre-MFA administrator session.
      await tx.update(adminSessions)
        .set({ revokedAt: Math.floor(now / 1_000) })
        .where(and(
          eq(adminSessions.email, ENV.adminEmail.trim().toLowerCase()),
          isNull(adminSessions.revokedAt),
        ));
      return codes;
    });
  }

  async verifyAndConsumeCode(code: string, now = Date.now()): Promise<boolean> {
    const db = await this.databaseProvider();
    const rows = await db.select()
      .from(adminMfa)
      .where(and(eq(adminMfa.id, ADMIN_MFA_ID), eq(adminMfa.enabled, 1)))
      .limit(1);
    if (rows.length !== 1) return false;

    const record = rows[0];
    const secret = decryptTotpSecret({
      ciphertext: record.secretCiphertext,
      nonce: record.secretNonce,
      authTag: record.secretAuthTag,
    }, requireEncryptionKey());
    const step = verifyTotpCode(secret, code, now, {
      lastAcceptedStep: record.lastAcceptedStep,
    });
    if (step === null) return false;

    const result = await db.update(adminMfa)
      .set({ lastAcceptedStep: step, updatedAt: now })
      .where(and(
        eq(adminMfa.id, ADMIN_MFA_ID),
        eq(adminMfa.enabled, 1),
        lt(adminMfa.lastAcceptedStep, step),
      ));
    return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
  }

  async generateRecoveryCodes(now = Date.now()): Promise<string[]> {
    const db = await this.databaseProvider();
    const codes = Array.from({ length: 10 }, () =>
      randomBytes(16).toString("hex").toUpperCase().match(/.{1,4}/gu)!.join("-"),
    );

    await db.transaction(async tx => {
      await tx.delete(adminMfaRecoveryCodes)
        .where(eq(adminMfaRecoveryCodes.ownerId, ADMIN_MFA_ID));
      await tx.insert(adminMfaRecoveryCodes).values(codes.map(code => ({
        codeHash: createHash("sha256").update(code.replace(/-/gu, ""), "utf8").digest("hex"),
        ownerId: ADMIN_MFA_ID,
        usedAt: null,
        createdAt: now,
      })));
    });

    return codes;
  }

  async consumeRecoveryCode(code: string, now = Date.now()): Promise<boolean> {
    const normalized = code.replace(/-/gu, "").toUpperCase();
    if (!/^[A-F0-9]{32}$/u.test(normalized)) return false;
    const db = await this.databaseProvider();
    const codeHash = createHash("sha256").update(normalized, "utf8").digest("hex");
    const result = await db.update(adminMfaRecoveryCodes)
      .set({ usedAt: now })
      .where(and(
        eq(adminMfaRecoveryCodes.codeHash, codeHash),
        eq(adminMfaRecoveryCodes.ownerId, ADMIN_MFA_ID),
        isNull(adminMfaRecoveryCodes.usedAt),
      ));
    return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
  }

  async createLoginChallenge(now = Date.now()): Promise<AdminMfaChallenge> {
    const db = await this.databaseProvider();
    await db.delete(adminMfaChallenges).where(lte(adminMfaChallenges.expiresAt, now));
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + CHALLENGE_TTL_MS;
    await db.insert(adminMfaChallenges).values({
      tokenHash: hashChallenge(token),
      attemptCount: 0,
      expiresAt,
      createdAt: now,
    });
    return { token, expiresAt };
  }

  async verifyLoginChallenge(token: string, code: string, now = Date.now()): Promise<boolean> {
    if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) return false;

    const db = await this.databaseProvider();
    const tokenHash = hashChallenge(token);

    // Lock the challenge so concurrent requests share one attempt budget and
    // only one request can consume its second factor.
    return db.transaction(async tx => {
      const challenges = await tx.select()
        .from(adminMfaChallenges)
        .where(and(
          eq(adminMfaChallenges.tokenHash, tokenHash),
          gt(adminMfaChallenges.expiresAt, now),
          lt(adminMfaChallenges.attemptCount, CHALLENGE_MAX_ATTEMPTS),
        ))
        .limit(1)
        .for("update");

      if (challenges.length !== 1) return false;

      const consumeTotp = async (): Promise<boolean> => {
        if (!/^\d{6}$/u.test(code)) return false;
        const records = await tx.select()
          .from(adminMfa)
          .where(and(eq(adminMfa.id, ADMIN_MFA_ID), eq(adminMfa.enabled, 1)))
          .limit(1);
        if (records.length !== 1) return false;

        const record = records[0];
        const secret = decryptTotpSecret({
          ciphertext: record.secretCiphertext,
          nonce: record.secretNonce,
          authTag: record.secretAuthTag,
        }, requireEncryptionKey());
        const step = verifyTotpCode(secret, code, now, {
          lastAcceptedStep: record.lastAcceptedStep,
        });
        if (step === null) return false;

        const result = await tx.update(adminMfa)
          .set({ lastAcceptedStep: step, updatedAt: now })
          .where(and(
            eq(adminMfa.id, ADMIN_MFA_ID),
            eq(adminMfa.enabled, 1),
            lt(adminMfa.lastAcceptedStep, step),
          ));
        return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
      };

      const consumeRecoveryCode = async (): Promise<boolean> => {
        const normalized = code.replace(/-/gu, "").toUpperCase();
        if (!/^[A-F0-9]{32}$/u.test(normalized)) return false;

        const codeHash = createHash("sha256").update(normalized, "utf8").digest("hex");
        const result = await tx.update(adminMfaRecoveryCodes)
          .set({ usedAt: now })
          .where(and(
            eq(adminMfaRecoveryCodes.codeHash, codeHash),
            eq(adminMfaRecoveryCodes.ownerId, ADMIN_MFA_ID),
            isNull(adminMfaRecoveryCodes.usedAt),
          ));
        return Number((result as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) === 1;
      };

      const accepted = /^\d{6}$/u.test(code)
        ? await consumeTotp()
        : await consumeRecoveryCode();

      if (!accepted) {
        await tx.update(adminMfaChallenges)
          .set({ attemptCount: sql`${adminMfaChallenges.attemptCount} + 1` })
          .where(eq(adminMfaChallenges.tokenHash, tokenHash));
        return false;
      }

      const deleted = await tx.delete(adminMfaChallenges)
        .where(eq(adminMfaChallenges.tokenHash, tokenHash));
      const affectedRows = Number((deleted as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0);
      if (affectedRows !== 1) {
        // Roll back second-factor consumption if the challenge was not consumed.
        throw new Error("Administrator MFA challenge could not be consumed atomically");
      }

      return true;
    });
  }

  async discardPendingEnrollment(now = Date.now()): Promise<void> {
    const db = await this.databaseProvider();
    await db.delete(adminMfa)
      .where(and(eq(adminMfa.id, ADMIN_MFA_ID), eq(adminMfa.enabled, 0)));
    await db.delete(adminMfaChallenges)
      .where(lt(adminMfaChallenges.expiresAt, now));
  }
}

export const adminMfaStore = new AdminMfaStore();
