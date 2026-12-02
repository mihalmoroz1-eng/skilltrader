CREATE TABLE IF NOT EXISTS `admin_mfa_recovery_codes` (
  `codeHash` varchar(64) NOT NULL,
  `ownerId` varchar(32) NOT NULL,
  `usedAt` bigint unsigned,
  `createdAt` bigint unsigned NOT NULL,
  CONSTRAINT `admin_mfa_recovery_codes_code_hash` PRIMARY KEY(`codeHash`),
  INDEX `admin_mfa_recovery_codes_owner_usage_idx` (`ownerId`, `usedAt`)
);
