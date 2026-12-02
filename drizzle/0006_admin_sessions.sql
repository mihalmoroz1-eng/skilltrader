CREATE TABLE IF NOT EXISTS `admin_sessions` (
  `id` varchar(64) NOT NULL,
  `email` varchar(320) NOT NULL,
  `expiresAt` bigint unsigned NOT NULL,
  `revokedAt` bigint unsigned,
  `createdAt` bigint unsigned NOT NULL,
  CONSTRAINT `admin_sessions_id` PRIMARY KEY(`id`),
  INDEX `admin_sessions_expires_at_idx` (`expiresAt`),
  INDEX `admin_sessions_email_idx` (`email`)
);
