CREATE TABLE IF NOT EXISTS `admin_mfa` (
  `id` varchar(32) NOT NULL,
  `secretCiphertext` text NOT NULL,
  `secretNonce` varchar(24) NOT NULL,
  `secretAuthTag` varchar(24) NOT NULL,
  `enabled` int unsigned NOT NULL DEFAULT 0,
  `lastAcceptedStep` bigint NOT NULL DEFAULT -1,
  `createdAt` bigint unsigned NOT NULL,
  `updatedAt` bigint unsigned NOT NULL,
  CONSTRAINT `admin_mfa_id` PRIMARY KEY(`id`)
);

CREATE TABLE IF NOT EXISTS `admin_mfa_challenges` (
  `tokenHash` varchar(64) NOT NULL,
  `attemptCount` int unsigned NOT NULL DEFAULT 0,
  `expiresAt` bigint unsigned NOT NULL,
  `createdAt` bigint unsigned NOT NULL,
  CONSTRAINT `admin_mfa_challenges_token_hash` PRIMARY KEY(`tokenHash`),
  INDEX `admin_mfa_challenges_expires_at_idx` (`expiresAt`)
);
