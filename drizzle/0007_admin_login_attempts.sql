CREATE TABLE IF NOT EXISTS `admin_login_attempts` (
  `bucketKey` varchar(64) NOT NULL,
  `attemptCount` int unsigned NOT NULL,
  `windowStartedAt` bigint unsigned NOT NULL,
  `expiresAt` bigint unsigned NOT NULL,
  CONSTRAINT `admin_login_attempts_bucket_key` PRIMARY KEY(`bucketKey`),
  INDEX `admin_login_attempts_expires_at_idx` (`expiresAt`)
);
