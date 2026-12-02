ALTER TABLE `historical_candles`
  DROP INDEX `historical_candles_symbol_interval_openTime_unique`,
  DROP INDEX `historical_candles_symbol_interval_time_idx`,
  ADD UNIQUE KEY `historical_candles_source_symbol_interval_openTime_unique`
    (`source`, `symbol`, `interval`, `openTime`),
  ADD KEY `historical_candles_source_symbol_interval_time_idx`
    (`source`, `symbol`, `interval`, `openTime`);

--> statement-breakpoint

ALTER TABLE `futures_order_book_snapshots`
  DROP INDEX `futures_order_book_symbol_observed_update_unique`,
  DROP INDEX `futures_order_book_symbol_observed_idx`,
  ADD UNIQUE KEY `futures_order_book_source_symbol_observed_update_unique`
    (`source`, `symbol`, `observedAt`, `lastUpdateId`),
  ADD KEY `futures_order_book_source_symbol_observed_idx`
    (`source`, `symbol`, `observedAt`);
