import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createConnection, type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { AdminMfaStore } from "./adminMfaStore";
import {
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
} from "./adminTotp";

const mysqlUrl = process.env.MYSQL_TEST_URL;
const TEST_NOW = 1_800_000_000_000;
const ENCRYPTION_KEY = Buffer.alloc(32, 0x71);

describe.skipIf(!mysqlUrl)("administrator MFA MySQL integration", () => {
  let connection: Connection;
  let database: ReturnType<typeof drizzle>;
  let store: AdminMfaStore;
  let secret: string;

  async function resetTables(): Promise<void> {
    await connection.query("DELETE FROM admin_mfa_challenges");
    await connection.query("DELETE FROM admin_mfa_recovery_codes");
    await connection.query("DELETE FROM admin_mfa");

    secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, ENCRYPTION_KEY);
    await connection.execute(
      `INSERT INTO admin_mfa
        (id, secretCiphertext, secretNonce, secretAuthTag, enabled, lastAcceptedStep, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, 1, -1, ?, ?)`,
      ["owner", encrypted.ciphertext, encrypted.nonce, encrypted.authTag, TEST_NOW, TEST_NOW],
    );
  }

  beforeAll(async () => {
    process.env.ADMIN_MFA_ENCRYPTION_KEY = ENCRYPTION_KEY.toString("base64");
    connection = await createConnection(mysqlUrl!);
    await connection.query(`CREATE TABLE IF NOT EXISTS admin_mfa (
      id varchar(32) NOT NULL PRIMARY KEY,
      secretCiphertext text NOT NULL,
      secretNonce varchar(24) NOT NULL,
      secretAuthTag varchar(24) NOT NULL,
      enabled int unsigned NOT NULL DEFAULT 0,
      lastAcceptedStep bigint NOT NULL DEFAULT -1,
      createdAt bigint unsigned NOT NULL,
      updatedAt bigint unsigned NOT NULL
    ) ENGINE=InnoDB`);
    await connection.query(`CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
      tokenHash varchar(64) NOT NULL PRIMARY KEY,
      attemptCount int unsigned NOT NULL DEFAULT 0,
      expiresAt bigint unsigned NOT NULL,
      createdAt bigint unsigned NOT NULL,
      INDEX admin_mfa_challenges_expires_at_idx (expiresAt)
    ) ENGINE=InnoDB`);
    await connection.query(`CREATE TABLE IF NOT EXISTS admin_mfa_recovery_codes (
      codeHash varchar(64) NOT NULL PRIMARY KEY,
      ownerId varchar(32) NOT NULL,
      usedAt bigint unsigned NULL,
      createdAt bigint unsigned NOT NULL,
      INDEX admin_mfa_recovery_owner_usage_idx (ownerId, usedAt)
    ) ENGINE=InnoDB`);

    database = drizzle(mysqlUrl!);
    store = new AdminMfaStore(async () => database);
    await resetTables();
  });

  afterAll(async () => {
    if (connection) {
      await connection.query("DROP TABLE IF EXISTS admin_mfa_challenges");
      await connection.query("DROP TABLE IF EXISTS admin_mfa_recovery_codes");
      await connection.query("DROP TABLE IF EXISTS admin_mfa");
      await connection.end();
    }
    if (database) await database.$client.end();
    delete process.env.ADMIN_MFA_ENCRYPTION_KEY;
  });

  it("allows exactly one concurrent verification of the same TOTP challenge", async () => {
    await resetTables();
    const challenge = await store.createLoginChallenge(TEST_NOW);
    const code = generateTotpCode(secret, TEST_NOW);

    const results = await Promise.all([
      store.verifyLoginChallenge(challenge.token, code, TEST_NOW),
      store.verifyLoginChallenge(challenge.token, code, TEST_NOW),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter(result => !result)).toHaveLength(1);
  });

  it("rejects replay of a TOTP time step across separate challenges", async () => {
    await resetTables();
    const first = await store.createLoginChallenge(TEST_NOW);
    const second = await store.createLoginChallenge(TEST_NOW);
    const code = generateTotpCode(secret, TEST_NOW);

    await expect(store.verifyLoginChallenge(first.token, code, TEST_NOW)).resolves.toBe(true);
    await expect(store.verifyLoginChallenge(second.token, code, TEST_NOW)).resolves.toBe(false);
  });

  it("consumes one recovery code at most once across concurrent challenges", async () => {
    await resetTables();
    const [recoveryCode] = await store.generateRecoveryCodes(TEST_NOW);
    const first = await store.createLoginChallenge(TEST_NOW);
    const second = await store.createLoginChallenge(TEST_NOW);

    const results = await Promise.all([
      store.verifyLoginChallenge(first.token, recoveryCode, TEST_NOW),
      store.verifyLoginChallenge(second.token, recoveryCode, TEST_NOW),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter(result => !result)).toHaveLength(1);
  });

  it("enforces the five-attempt challenge budget atomically", async () => {
    await resetTables();
    const challenge = await store.createLoginChallenge(TEST_NOW);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(store.verifyLoginChallenge(challenge.token, "invalid-recovery-code", TEST_NOW))
        .resolves.toBe(false);
    }

    await expect(
      store.verifyLoginChallenge(challenge.token, generateTotpCode(secret, TEST_NOW), TEST_NOW),
    ).resolves.toBe(false);
  });

  it("rejects expired challenges", async () => {
    await resetTables();
    const challenge = await store.createLoginChallenge(TEST_NOW);

    await expect(
      store.verifyLoginChallenge(challenge.token, generateTotpCode(secret, TEST_NOW), TEST_NOW + 5 * 60_000),
    ).resolves.toBe(false);
  });
});
