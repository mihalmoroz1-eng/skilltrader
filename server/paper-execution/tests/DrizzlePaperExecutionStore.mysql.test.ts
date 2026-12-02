import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createConnection, type Connection } from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { getDb } from "../../db";
import {
  DrizzlePaperExecutionStore,
  PaperStateConflictError,
} from "../core/DrizzlePaperExecutionStore";
import type {
  PaperPosition,
  PaperSignalRevalidationAudit,
} from "../core/PaperExecutionEngine";

const mysqlUrl = process.env.MYSQL_TEST_URL;
const now = Date.now();
const dailyLossDate = new Date(now).toISOString().slice(0, 10);
const signalId = "b".repeat(24);
const marketRunId = "owner-isolation-test-run";

describe.skipIf(!mysqlUrl)("PAPER Drizzle store MySQL owner isolation", () => {
  let connection: Connection;
  let store: DrizzlePaperExecutionStore;

  async function applyMigration(fileName: string): Promise<void> {
    const sql = await readFile(resolve(process.cwd(), "drizzle", fileName), "utf8");
    const statements = sql.split(";").map(statement => statement.trim()).filter(Boolean);
    for (const statement of statements) {
      await connection.query(statement);
    }
  }

  async function seedFixtures(signalStatus: "pending" | "accepted" = "pending"): Promise<number> {
    await connection.query("DELETE FROM paper_events");
    await connection.query("DELETE FROM paper_positions");
    await connection.query("DELETE FROM paper_signal_reviews");
    await connection.query("DELETE FROM paper_accounts");

    for (const userOpenId of ["owner-a", "owner-b"]) {
      await connection.execute(
        `INSERT INTO paper_accounts
          (userOpenId, currency, startingBalance, cashBalance, realizedDailyLoss, dailyLossDate,
           riskPerTradeBps, maxDailyLossBps, maxGrossExposureBps, maxOpenPositions, feeBps, slippageBps)
         VALUES (?, 'USDT', '10000', '10000', '0', ?, 50, 200, 10000, 3, 5, 5)`,
        [userOpenId, dailyLossDate],
      );
    }

    await connection.execute(
      `INSERT INTO paper_signal_reviews
        (userOpenId, signalId, marketRunId, validationDigest, marketEvidenceDigest,
         symbol, interval, marketDataSource, direction, thesisCodes, status,
         createdAt, createdAtMs, expiresAtMs)
       VALUES ('owner-b', ?, ?, ?, ?, 'BTCUSDT', '15m', 'binance-spot', 'LONG', ?, ?, ?, ?, ?)`,
      [
        signalId, marketRunId, "c".repeat(64), "d".repeat(64),
        JSON.stringify(["close_above_ema20"]), signalStatus,
        new Date(now - 1_000), now - 1_000, now + 300_000,
      ],
    );

    const [insertResult] = await connection.execute(
      `INSERT INTO paper_positions
        (userOpenId, signalId, marketRunId, symbol, interval, marketDataSource,
         executionPriceSource, instrumentRulesSource, side, quantity, notional,
         entryPrice, stopPrice, targetPrice, contractMultiplier, tickSize, entryFee,
         status, openedAt, feesPaid)
       VALUES ('owner-b', ?, ?, 'BTCUSDT', '15m', 'binance-spot',
         'binance-usdm-futures', 'binance-usdm-instrument-rules', 'LONG', '0.1', '10',
         '100', '98', '104', '1', '0.1', '0.01', 'open', ?, '0.01')`,
      [signalId, marketRunId, now - 60_000],
    );
    return Number((insertResult as { insertId: number }).insertId);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = mysqlUrl!;
    connection = await createConnection(mysqlUrl!);
    await connection.query("DROP TABLE IF EXISTS paper_events");
    await connection.query("DROP TABLE IF EXISTS paper_positions");
    await connection.query("DROP TABLE IF EXISTS paper_signal_reviews");
    await connection.query("DROP TABLE IF EXISTS paper_accounts");
    await applyMigration("0002_paper_execution.sql");
    await applyMigration("0005_paper_market_provenance.sql");
    await applyMigration("0008_paper_signal_lifecycle.sql");
    store = new DrizzlePaperExecutionStore();
    await seedFixtures();
  });

  beforeEach(async () => {
    await seedFixtures();
  });

  afterAll(async () => {
    if (connection) {
      await connection.query("DROP TABLE IF EXISTS paper_events");
      await connection.query("DROP TABLE IF EXISTS paper_positions");
      await connection.query("DROP TABLE IF EXISTS paper_signal_reviews");
      await connection.query("DROP TABLE IF EXISTS paper_accounts");
      await connection.end();
    }
    const database = await getDb();
    if (database) await database.$client.end();
    delete process.env.DATABASE_URL;
  });

  it("does not expose another owner's positions through direct or collection reads", async () => {
    const positionId = await seedFixtures();

    await expect(store.getPosition("owner-a", positionId)).resolves.toBeNull();
    await expect(store.getOpenPositions("owner-a")).resolves.toEqual([]);
    await expect(store.listPositions("owner-a")).resolves.toEqual([]);
    await expect(store.getPosition("owner-b", positionId)).resolves.toMatchObject({
      userOpenId: "owner-b",
      id: positionId,
      status: "open",
    });
  });

  it("cannot close or mutate another owner's position or account", async () => {
    const positionId = await seedFixtures();
    const closedPosition: PaperPosition = {
      id: positionId,
      userOpenId: "owner-a",
      signalId: "a".repeat(24),
      marketRunId: "attacker-run",
      marketDataSource: "binance-spot",
      executionPriceSource: "binance-usdm-futures",
      instrumentRulesSource: "binance-usdm-instrument-rules",
      symbol: "BTCUSDT",
      interval: "15m",
      side: "LONG",
      quantity: "0.1",
      notional: "10",
      entryPrice: "100",
      stopPrice: "98",
      targetPrice: "104",
      contractMultiplier: "1",
      tickSize: "0.1",
      entryFee: "0.01",
      status: "closed",
      openedAt: now - 60_000,
      closedAt: now,
      exitPrice: "101",
      grossPnl: "0.1",
      netPnl: "0.08",
      feesPaid: "0.02",
      exitReason: "manual",
    };

    await expect(store.closePositionAtomic({
      userOpenId: "owner-a",
      positionId,
      closedPosition,
      expectedCashBalance: "10000",
      expectedDailyLoss: "0",
      expectedDailyLossDate: dailyLossDate,
      newCashBalance: "10000.08",
      newDailyLoss: "0",
      dailyLossDate,
      now,
    })).rejects.toBeInstanceOf(PaperStateConflictError);

    await expect(store.getAccount("owner-a")).resolves.toMatchObject({ cashBalance: "10000" });
    await expect(store.getPosition("owner-b", positionId)).resolves.toMatchObject({
      userOpenId: "owner-b",
      status: "open",
      exitPrice: undefined,
    });
  });

  it("cannot read, accept, supersede or expire another owner's signal", async () => {
    await seedFixtures("pending");

    await expect(store.getSignal("owner-a", signalId)).resolves.toBeNull();
    await expect(store.setSignalStatus("owner-a", signalId, "accepted", now))
      .rejects.toBeInstanceOf(PaperStateConflictError);
    await expect(store.supersedeSignal("owner-a", signalId, now, {
      checkedAt: now,
      digest: "e".repeat(64),
      reasonCode: "test",
      primaryDirection: "NEUTRAL",
      confirmationIntervals: [],
      multiTimeframeStatus: null,
    } satisfies PaperSignalRevalidationAudit)).resolves.toBe(false);
    await store.expireSignal("owner-a", signalId, now);

    await expect(store.getSignal("owner-b", signalId)).resolves.toMatchObject({
      userOpenId: "owner-b",
      status: "pending",
    });
  });

  it("cannot consume another owner's accepted signal or change either account", async () => {
    const positionId = await seedFixtures("accepted");
    const input: Parameters<DrizzlePaperExecutionStore["openPositionAtomic"]>[0] = {
      userOpenId: "owner-a",
      signalId,
      position: {
        userOpenId: "owner-a",
        signalId: "a".repeat(24),
        marketRunId: "attacker-run",
        marketDataSource: "binance-spot",
        executionPriceSource: "binance-usdm-futures",
        instrumentRulesSource: "binance-usdm-instrument-rules",
        symbol: "BTCUSDT",
        interval: "15m",
        side: "LONG",
        quantity: "0.1",
        notional: "10",
        entryPrice: "100",
        stopPrice: "98",
        targetPrice: "104",
        contractMultiplier: "1",
        tickSize: "0.1",
        entryFee: "0.01",
        status: "open",
        openedAt: now,
        feesPaid: "0.01",
      },
      expectedCashBalance: "10000",
      expectedDailyLoss: "0",
      expectedDailyLossDate: dailyLossDate,
      expectedOpenNotional: "0",
      expectedOpenPositions: 0,
      newCashBalance: "9990",
      newDailyLoss: "0",
      dailyLossDate,
      expectedSignalCreatedAt: now - 1_000,
      expectedSignalExpiresAt: now + 300_000,
      revalidationAudit: {
        checkedAt: now,
        digest: "f".repeat(64),
        reasonCode: "test",
        primaryDirection: "LONG",
        confirmationIntervals: [],
        multiTimeframeStatus: "aligned",
      },
      now,
    };

    await expect(store.openPositionAtomic(input)).rejects.toBeInstanceOf(PaperStateConflictError);
    await expect(store.getAccount("owner-a")).resolves.toMatchObject({ cashBalance: "10000" });
    await expect(store.getAccount("owner-b")).resolves.toMatchObject({ cashBalance: "10000" });
    await expect(store.getSignal("owner-b", signalId)).resolves.toMatchObject({ status: "accepted" });
    await expect(store.listPositions("owner-a")).resolves.toEqual([]);
    await expect(store.getPosition("owner-b", positionId)).resolves.toMatchObject({ status: "open" });
  });
});
