import { bigint, int, mediumtext, mysqlEnum, mysqlTable, text, timestamp, varchar, uniqueIndex, index } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 * Extend this file with additional tables as your product grows.
 * Columns use camelCase to match both database fields and generated types.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/** Server-side revocation records for the single configured administrator. */
export const adminSessions = mysqlTable("admin_sessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  email: varchar("email", { length: 320 }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  revokedAt: bigint("revokedAt", { mode: "number", unsigned: true }),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  expiryIndex: index("admin_sessions_expires_at_idx").on(table.expiresAt),
  emailIndex: index("admin_sessions_email_idx").on(table.email),
}));

/** Shared single-owner login attempt window; intentionally contains no IP or email data. */
export const adminLoginAttempts = mysqlTable("admin_login_attempts", {
  bucketKey: varchar("bucketKey", { length: 64 }).primaryKey(),
  attemptCount: int("attemptCount", { unsigned: true }).notNull(),
  windowStartedAt: bigint("windowStartedAt", { mode: "number", unsigned: true }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  expiryIndex: index("admin_login_attempts_expires_at_idx").on(table.expiresAt),
}));

/** Decimal exchange values are strings; no floating-point conversion is performed. */
export const historicalCandles = mysqlTable("historical_candles", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  interval: varchar("interval", { length: 4 }).notNull(),
  openTime: bigint("openTime", { mode: "number" }).notNull(),
  closeTime: bigint("closeTime", { mode: "number" }).notNull(),
  open: varchar("open", { length: 80 }).notNull(),
  high: varchar("high", { length: 80 }).notNull(),
  low: varchar("low", { length: 80 }).notNull(),
  close: varchar("close", { length: 80 }).notNull(),
  volume: varchar("volume", { length: 80 }).notNull(),
  quoteVolume: varchar("quoteVolume", { length: 80 }).notNull(),
  tradeCount: int("tradeCount", { unsigned: true }).notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  fetchedAt: bigint("fetchedAt", { mode: "number" }).notNull(),
}, table => ({
  candleUnique: uniqueIndex("historical_candles_source_symbol_interval_openTime_unique")
    .on(table.source, table.symbol, table.interval, table.openTime),
  rangeIndex: index("historical_candles_source_symbol_interval_time_idx")
    .on(table.source, table.symbol, table.interval, table.openTime),
}));


/** Virtual-only trading ledger. These tables never map to exchange order endpoints. */
export const paperAccounts = mysqlTable("paper_accounts", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull(),
  currency: varchar("currency", { length: 8 }).default("USDT").notNull(),
  startingBalance: varchar("startingBalance", { length: 40 }).notNull(),
  cashBalance: varchar("cashBalance", { length: 40 }).notNull(),
  realizedDailyLoss: varchar("realizedDailyLoss", { length: 40 }).default("0").notNull(),
  dailyLossDate: varchar("dailyLossDate", { length: 10 }).notNull(),
  riskPerTradeBps: int("riskPerTradeBps", { unsigned: true }).notNull(),
  maxDailyLossBps: int("maxDailyLossBps", { unsigned: true }).notNull(),
  maxGrossExposureBps: int("maxGrossExposureBps", { unsigned: true }).notNull(),
  maxOpenPositions: int("maxOpenPositions", { unsigned: true }).notNull(),
  feeBps: int("feeBps", { unsigned: true }).notNull(),
  slippageBps: int("slippageBps", { unsigned: true }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userUnique: uniqueIndex("paper_accounts_userOpenId_unique").on(table.userOpenId),
}));

export const paperSignalReviews = mysqlTable("paper_signal_reviews", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull(),
  signalId: varchar("signalId", { length: 24 }).notNull(),
  marketRunId: varchar("marketRunId", { length: 128 }).notNull(),
  validationDigest: varchar("validationDigest", { length: 64 }).notNull(),
  marketEvidenceDigest: varchar("marketEvidenceDigest", { length: 64 }).notNull(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  interval: varchar("interval", { length: 4 }).notNull(),
  marketDataSource: varchar("marketDataSource", { length: 40 }).default("binance-spot").notNull(),
  direction: mysqlEnum("direction", ["LONG", "SHORT"]).notNull(),
  thesisCodes: text("thesisCodes").notNull(),
  status: mysqlEnum("status", ["pending", "accepted", "dismissed", "consumed", "expired", "superseded"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  createdAtMs: bigint("createdAtMs", { mode: "number", unsigned: true }).notNull(),
  expiresAtMs: bigint("expiresAtMs", { mode: "number", unsigned: true }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userSignalUnique: uniqueIndex("paper_signal_reviews_user_signal_unique").on(table.userOpenId, table.signalId),
  userStatusIndex: index("paper_signal_reviews_user_status_idx").on(table.userOpenId, table.status),
  userMarketCreatedAtIndex: index("paper_signal_reviews_user_market_created_at_idx")
    .on(table.userOpenId, table.symbol, table.interval, table.createdAtMs),
}));

export const paperPositions = mysqlTable("paper_positions", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull(),
  signalId: varchar("signalId", { length: 24 }).notNull(),
  marketRunId: varchar("marketRunId", { length: 128 }).notNull(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  interval: varchar("interval", { length: 4 }).notNull(),
  marketDataSource: varchar("marketDataSource", { length: 40 }).default("binance-spot").notNull(),
  executionPriceSource: varchar("executionPriceSource", { length: 40 }).default("binance-usdm-futures").notNull(),
  instrumentRulesSource: varchar("instrumentRulesSource", { length: 40 }).default("binance-usdm-instrument-rules").notNull(),
  side: mysqlEnum("side", ["LONG", "SHORT"]).notNull(),
  quantity: varchar("quantity", { length: 40 }).notNull(),
  notional: varchar("notional", { length: 40 }).notNull(),
  entryPrice: varchar("entryPrice", { length: 40 }).notNull(),
  stopPrice: varchar("stopPrice", { length: 40 }).notNull(),
  targetPrice: varchar("targetPrice", { length: 40 }),
  contractMultiplier: varchar("contractMultiplier", { length: 40 }).notNull(),
  tickSize: varchar("tickSize", { length: 40 }).notNull(),
  entryFee: varchar("entryFee", { length: 40 }).notNull(),
  status: mysqlEnum("status", ["open", "closed"]).default("open").notNull(),
  openedAt: bigint("openedAt", { mode: "number" }).notNull(),
  closedAt: bigint("closedAt", { mode: "number" }),
  exitPrice: varchar("exitPrice", { length: 40 }),
  grossPnl: varchar("grossPnl", { length: 40 }),
  netPnl: varchar("netPnl", { length: 40 }),
  feesPaid: varchar("feesPaid", { length: 40 }).default("0").notNull(),
  exitReason: mysqlEnum("exitReason", ["manual", "stop_loss", "take_profit", "end_of_data"]),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userSignalUnique: uniqueIndex("paper_positions_user_signal_unique").on(table.userOpenId, table.signalId),
  userStatusIndex: index("paper_positions_user_status_idx").on(table.userOpenId, table.status),
  userSymbolIndex: index("paper_positions_user_symbol_idx").on(table.userOpenId, table.symbol),
}));

export const paperEvents = mysqlTable("paper_events", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull(),
  eventType: mysqlEnum("eventType", ["account_initialized", "signal_recorded", "signal_accepted", "signal_dismissed", "signal_consumed", "signal_expired", "signal_superseded", "position_opened", "position_closed"]).notNull(),
  entityId: varchar("entityId", { length: 64 }),
  eventPayload: text("eventPayload").notNull(),
  occurredAt: bigint("occurredAt", { mode: "number" }).notNull(),
}, table => ({
  userTimeIndex: index("paper_events_user_time_idx").on(table.userOpenId, table.occurredAt),
}));


/** Immutable public Futures order-book observations; observedAt is the conservative local receipt time. */
export const futuresOrderBookSnapshots = mysqlTable("futures_order_book_snapshots", {
  id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
  symbol: varchar("symbol", { length: 20 }).notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  observedAt: bigint("observedAt", { mode: "number" }).notNull(),
  fetchedAt: bigint("fetchedAt", { mode: "number" }).notNull(),
  lastUpdateId: bigint("lastUpdateId", { mode: "number", unsigned: true }).notNull(),
  bestBid: varchar("bestBid", { length: 80 }).notNull(),
  bestAsk: varchar("bestAsk", { length: 80 }).notNull(),
  bidsJson: mediumtext("bidsJson").notNull(),
  asksJson: mediumtext("asksJson").notNull(),
  bidLevels: int("bidLevels", { unsigned: true }).notNull(),
  askLevels: int("askLevels", { unsigned: true }).notNull(),
  contentDigest: varchar("contentDigest", { length: 64 }).notNull(),
}, table => ({
  observationUnique: uniqueIndex("futures_order_book_source_symbol_observed_update_unique")
    .on(table.source, table.symbol, table.observedAt, table.lastUpdateId),
  timeIndex: index("futures_order_book_source_symbol_observed_idx")
    .on(table.source, table.symbol, table.observedAt),
}));


/** Single-owner administrator MFA state. Secret material is AES-256-GCM encrypted. */
export const adminMfa = mysqlTable("admin_mfa", {
  id: varchar("id", { length: 32 }).primaryKey(),
  secretCiphertext: text("secretCiphertext").notNull(),
  secretNonce: varchar("secretNonce", { length: 24 }).notNull(),
  secretAuthTag: varchar("secretAuthTag", { length: 24 }).notNull(),
  enabled: int("enabled", { unsigned: true }).default(0).notNull(),
  lastAcceptedStep: bigint("lastAcceptedStep", { mode: "number" }).default(-1).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
});

/** Short-lived, hashed login challenges; the raw challenge never reaches the database. */
export const adminMfaChallenges = mysqlTable("admin_mfa_challenges", {
  tokenHash: varchar("tokenHash", { length: 64 }).primaryKey(),
  attemptCount: int("attemptCount", { unsigned: true }).default(0).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  expiryIndex: index("admin_mfa_challenges_expires_at_idx").on(table.expiresAt),
}));


/** Single-use recovery codes are stored only as SHA-256 hashes. */
export const adminMfaRecoveryCodes = mysqlTable("admin_mfa_recovery_codes", {
  codeHash: varchar("codeHash", { length: 64 }).primaryKey(),
  ownerId: varchar("ownerId", { length: 32 }).notNull(),
  usedAt: bigint("usedAt", { mode: "number", unsigned: true }),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  ownerUsageIndex: index("admin_mfa_recovery_codes_owner_usage_idx").on(table.ownerId, table.usedAt),
}));


/** Owner-controlled, provenance-bearing memory available to explicitly scoped AI agents. */
export const agentMemoryEntries = mysqlTable("agent_memory_entries", {
  id: varchar("id", { length: 36 }).primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull(),
  agentId: varchar("agentId", { length: 32 }),
  memoryType: mysqlEnum("memoryType", ["fact", "decision", "lesson", "project_preference"]).notNull(),
  content: mediumtext("content").notNull(),
  sourceType: mysqlEnum("sourceType", ["owner_note", "agent_mission", "code_review", "market_analysis"]).notNull(),
  sourceDigest: varchar("sourceDigest", { length: 64 }).notNull(),
  confidenceBps: int("confidenceBps", { unsigned: true }).notNull(),
  ownerApproved: int("ownerApproved", { unsigned: true }).default(1).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }),
  archivedAt: bigint("archivedAt", { mode: "number", unsigned: true }),
}, table => ({
  ownerCreatedIndex: index("agent_memory_owner_created_idx").on(table.ownerOpenId, table.createdAt),
  ownerAgentIndex: index("agent_memory_owner_agent_idx").on(table.ownerOpenId, table.agentId),
  sourceDigestIndex: index("agent_memory_source_digest_idx").on(table.sourceDigest),
}));

/** Append-only execution ledger for completed AI agent missions. */
export const agentMissions = mysqlTable("agent_missions", {
  missionId: varchar("missionId", { length: 36 }).primaryKey(),
  runId: varchar("runId", { length: 36 }).notNull(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull(),
  agentId: varchar("agentId", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["queued", "running", "completed", "rejected", "failed", "cancelled"]).notNull(),
  attemptCount: int("attemptCount", { unsigned: true }).notNull(),
  attemptBudget: int("attemptBudget", { unsigned: true }).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  updatedAt: bigint("updatedAt", { mode: "number", unsigned: true }).notNull(),
  startedAt: bigint("startedAt", { mode: "number", unsigned: true }),
  finishedAt: bigint("finishedAt", { mode: "number", unsigned: true }),
  promptVersion: varchar("promptVersion", { length: 80 }).notNull(),
  sourceDigest: varchar("sourceDigest", { length: 64 }).notNull(),
  model: varchar("model", { length: 120 }),
  resultDigest: varchar("resultDigest", { length: 64 }),
  failureCode: mysqlEnum("failureCode", [
    "input_rejected", "model_call_failed", "invalid_model_output",
    "call_budget_exhausted", "deadline_exceeded", "cancelled_by_owner",
  ]),
}, table => ({
  ownerCreatedIndex: index("agent_missions_owner_created_idx").on(table.ownerOpenId, table.createdAt),
  runIndex: index("agent_missions_run_idx").on(table.runId),
  agentStatusIndex: index("agent_missions_agent_status_idx").on(table.agentId, table.status),
}));


/** Owner-approved AI decisions. The payload is immutable after proposal creation. */
export const agentDecisionProposals = mysqlTable("agent_decision_proposals", {
  id: varchar("id", { length: 36 }).primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull(),
  runId: varchar("runId", { length: 36 }).notNull(),
  actionType: mysqlEnum("actionType", ["paper_open_position", "paper_close_position", "strategy_change", "risk_limit_change"]).notNull(),
  payloadJson: mediumtext("payloadJson").notNull(),
  decisionDigest: varchar("decisionDigest", { length: 64 }).notNull(),
  rationale: text("rationale").notNull(),
  consensusJson: mediumtext("consensusJson").notNull(),
  status: mysqlEnum("status", ["pending", "approved", "rejected", "expired", "executing", "executed", "failed"]).default("pending").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  approvedAt: bigint("approvedAt", { mode: "number", unsigned: true }),
  executedAt: bigint("executedAt", { mode: "number", unsigned: true }),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  ownerIdempotencyUnique: uniqueIndex("agent_decision_owner_idempotency_unique").on(table.ownerOpenId, table.idempotencyKey),
  ownerStatusExpiryIndex: index("agent_decision_owner_status_expiry_idx").on(table.ownerOpenId, table.status, table.expiresAt),
  runIndex: index("agent_decision_run_idx").on(table.runId),
}));

/** Append-only owner decision and execution audit trail. */
export const agentDecisionAudit = mysqlTable("agent_decision_audit", {
  id: varchar("id", { length: 36 }).primaryKey(),
  proposalId: varchar("proposalId", { length: 36 }).notNull(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull(),
  eventType: mysqlEnum("eventType", ["proposed", "approved", "rejected", "expired", "execution_claimed", "executed", "execution_failed"]).notNull(),
  decisionDigest: varchar("decisionDigest", { length: 64 }).notNull(),
  detailJson: mediumtext("detailJson").notNull(),
  occurredAt: bigint("occurredAt", { mode: "number", unsigned: true }).notNull(),
}, table => ({
  proposalTimeIndex: index("agent_decision_audit_proposal_time_idx").on(table.proposalId, table.occurredAt),
  ownerTimeIndex: index("agent_decision_audit_owner_time_idx").on(table.ownerOpenId, table.occurredAt),
}));
