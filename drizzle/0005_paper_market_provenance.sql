ALTER TABLE `paper_signal_reviews`
  ADD COLUMN `marketDataSource` varchar(40) NOT NULL DEFAULT 'binance-spot';

ALTER TABLE `paper_positions`
  ADD COLUMN `marketDataSource` varchar(40) NOT NULL DEFAULT 'binance-spot',
  ADD COLUMN `executionPriceSource` varchar(40) NOT NULL DEFAULT 'binance-usdm-futures',
  ADD COLUMN `instrumentRulesSource` varchar(40) NOT NULL DEFAULT 'binance-usdm-instrument-rules';
