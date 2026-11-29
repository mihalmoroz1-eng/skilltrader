-- Persist a server-issued expiry for every review candidate.
-- Existing rows receive the same five-minute policy that was previously
-- enforced only during PAPER position opening.
ALTER TABLE `paper_signal_reviews`
  ADD COLUMN `expiresAt` timestamp NULL AFTER `createdAt`;

UPDATE `paper_signal_reviews`
SET `expiresAt` = DATE_ADD(`createdAt`, INTERVAL 5 MINUTE)
WHERE `expiresAt` IS NULL;

ALTER TABLE `paper_signal_reviews`
  MODIFY COLUMN `expiresAt` timestamp NOT NULL,
  MODIFY COLUMN `status` enum('pending','accepted','dismissed','consumed','expired','superseded') NOT NULL DEFAULT 'pending',
  ADD INDEX `paper_signal_reviews_user_market_status_idx`
    (`userOpenId`, `symbol`, `interval`, `status`, `createdAt`);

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
