-- Preserve exact server-issued epoch milliseconds. MySQL TIMESTAMP without
-- fractional precision is insufficient for the five-minute review TTL.
ALTER TABLE `paper_signal_reviews`
  ADD COLUMN `createdAtMs` bigint unsigned NULL AFTER `createdAt`,
  ADD COLUMN `expiresAtMs` bigint unsigned NULL AFTER `createdAtMs`;

UPDATE `paper_signal_reviews`
SET
  `createdAtMs` = CAST(UNIX_TIMESTAMP(`createdAt`) * 1000 AS UNSIGNED),
  `expiresAtMs` = CAST(UNIX_TIMESTAMP(DATE_ADD(`createdAt`, INTERVAL 5 MINUTE)) * 1000 AS UNSIGNED)
WHERE `createdAtMs` IS NULL OR `expiresAtMs` IS NULL;

ALTER TABLE `paper_signal_reviews`
  MODIFY COLUMN `createdAtMs` bigint unsigned NOT NULL,
  MODIFY COLUMN `expiresAtMs` bigint unsigned NOT NULL,
  MODIFY COLUMN `status` enum('pending','accepted','dismissed','consumed','expired','superseded') NOT NULL DEFAULT 'pending',
  ADD INDEX `paper_signal_reviews_user_market_created_at_idx`
    (`userOpenId`, `symbol`, `interval`, `createdAtMs`);

ALTER TABLE `paper_events`
  MODIFY COLUMN `eventType` enum(
    'account_initialized',
    'signal_recorded',
    'signal_accepted',
    'signal_dismissed',
    'signal_consumed',
    'signal_expired',
    'signal_superseded',
    'position_opened',
    'position_closed'
  ) NOT NULL;
