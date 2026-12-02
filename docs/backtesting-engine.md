# Backtesting Engine

## Scope
The modular backtesting engine evaluates deterministic EMA Crossover, RSI Mean Reversion, MACD Momentum, Breakout and Donchian + ATR strategies on stored, closed Binance Spot historical candles. Both use the same deterministic execution core and are separate from synthetic Monte Carlo scenario simulation.

## Execution model
- EMA crossover and RSI threshold-crossing events are computed from a completed candle.
- RSI Mean Reversion enters LONG when RSI crosses upward through the oversold threshold and SHORT when it crosses downward through the overbought threshold. Direction-specific exit events close only the matching side.
- MACD Momentum enters LONG when the MACD line crosses above its signal line and SHORT when it crosses below. MACD and signal-line warm-up must be complete before a crossing can be evaluated.
- Breakout enters LONG only when a completed candle closes above the highest high of the preceding lookback window plus the configured basis-point buffer; SHORT requires a close below the preceding window's lowest low minus the buffer. Wick-only breaks do not trigger entries. The range excludes the signal candle, and the next candle open is the earliest fill.
- Donchian + ATR uses a preceding-candle Highest High / Lowest Low channel and Wilder ATR. A close beyond the buffered prior range confirms the signal; the ATR stop distance is sampled from that completed signal candle and applied at the next candle open. The minimum stop distance must exceed the configured equity-risk budget.\n- Entries and opposite-signal exits are filled at the following candle open, with configured adverse slippage.
- Stop-loss and take-profit are evaluated against each candle's high/low after entry.
- If both levels are touched within one candle, stop-loss is assumed first because OHLC data does not reveal the intrabar path.
- Gaps in the historical series reject the run rather than allowing indicators to bridge missing data.
- Strategy-specific warm-up candles do not create trades.
- The selected strategy ID and its full parameter configuration are included in the reproducible run identity.

## Risk and costs
- Position risk budget and stop distance determine notional size. For Donchian + ATR, quantity is sized from equity × risk fraction ÷ ATR-derived stop distance, subject to the 1x equity notional cap.
- Notional exposure is capped at 1x current equity; leverage is not simulated.
- Fees and slippage are charged on entry and exit.
- A single position is held at a time. Pyramiding and partial fills are not modeled.

## Metrics
The engine reports final equity, net profit, total return, maximum marked-to-market drawdown, win rate, profit factor, average trade return, fees, and per-trade entry/exit data.

## Safety
- The protected tRPC endpoint reads from the historical candle store only.
- Maximum 50,000 candles per run.
- The result includes executionEligible=false. Backtesting is research output, not a signal approval, PAPER order, or LIVE execution.
- The public backtest, Strategy Benchmark and Walk-Forward workflows support EMA Crossover, RSI Mean Reversion, MACD Momentum, Breakout and Donchian + ATR. Strategy Portfolio Intelligence compares all five on identical out-of-sample windows. Strategy Robustness remains explicitly EMA-only because its neighboring-parameter sensitivity analysis is EMA-specific. Strategy benchmark comparisons reuse the selected strategy against Buy & Hold 1x, risk-matched Buy & Hold and cash controls.


## Historical liquidity data boundary

Backtests must not use current public order-book depth to model fills at past candle timestamps. The historical Futures order-book archive is manually populated with timestamped observations and exposes a causal lookup that only selects snapshots observed at or before a decision time. Missing or stale snapshots remain unavailable; no interpolation or synthetic depth is allowed. The existing backtest execution model remains unchanged until a separate integration validates archive coverage, snapshot age, side-aware depth consumption and behavior when a complete virtual fill is not supported.
