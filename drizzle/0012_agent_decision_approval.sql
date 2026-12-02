CREATE TABLE IF NOT EXISTS `agent_decision_proposals` (
  `id` varchar(36) NOT NULL,
  `ownerOpenId` varchar(64) NOT NULL,
  `runId` varchar(36) NOT NULL,
  `actionType` enum('paper_open_position','paper_close_position','strategy_change','risk_limit_change') NOT NULL,
  `payloadJson` mediumtext NOT NULL,
  `decisionDigest` varchar(64) NOT NULL,
  `rationale` text NOT NULL,
  `consensusJson` mediumtext NOT NULL,
  `status` enum('pending','approved','rejected','expired','executing','executed','failed') NOT NULL DEFAULT 'pending',
  `idempotencyKey` varchar(64) NOT NULL,
  `expiresAt` bigint unsigned NOT NULL,
  `approvedAt` bigint unsigned,
  `executedAt` bigint unsigned,
  `createdAt` bigint unsigned NOT NULL,
  CONSTRAINT `agent_decision_proposals_id` PRIMARY KEY(`id`),
  UNIQUE KEY `agent_decision_owner_idempotency_unique` (`ownerOpenId`, `idempotencyKey`),
  KEY `agent_decision_owner_status_expiry_idx` (`ownerOpenId`, `status`, `expiresAt`),
  KEY `agent_decision_run_idx` (`runId`)
);

CREATE TABLE IF NOT EXISTS `agent_decision_audit` (
  `id` varchar(36) NOT NULL,
  `proposalId` varchar(36) NOT NULL,
  `ownerOpenId` varchar(64) NOT NULL,
  `eventType` enum('proposed','approved','rejected','expired','execution_claimed','executed','execution_failed') NOT NULL,
  `decisionDigest` varchar(64) NOT NULL,
  `detailJson` mediumtext NOT NULL,
  `occurredAt` bigint unsigned NOT NULL,
  CONSTRAINT `agent_decision_audit_id` PRIMARY KEY(`id`),
  KEY `agent_decision_audit_proposal_time_idx` (`proposalId`, `occurredAt`),
  KEY `agent_decision_audit_owner_time_idx` (`ownerOpenId`, `occurredAt`)
);
