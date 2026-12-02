# AI Strategy Research Library

## Purpose

SkillTrade's strategy author is a constrained research agent. It may propose only an allow-listed deterministic template. The generated text is descriptive metadata; only validated numeric parameters are compiled into the backtest engine. No model-generated code is executed.

## Current strategy templates

| Template | Market hypothesis | Primary use case | Main failure mode |
| --- | --- | --- | --- |
| EMA crossover | Persistent directional movement | Trend transitions | Whipsaws in sideways markets |
| MACD momentum | Momentum confirmation across moving averages | Trend continuation | Lag and late entries |
| RSI mean reversion | Short-term price dislocation reverts | Range-bound markets | Repeated losses during strong trends |
| Range breakout | Close beyond a prior high/low range | Volatility expansion | False breakouts |
| Donchian + ATR | Close-confirmed channel breakout with volatility-scaled stop distance | Sustained trends and breakouts | Choppy markets and volatility spikes |

## Research evidence and design implications

- Time-series momentum has documented persistence across multiple futures asset classes over 1–12 month horizons (Moskowitz, Ooi & Pedersen, *Journal of Financial Economics*, 2012).
- Crypto momentum evidence is mixed and tail-sensitive. Research on large-cap crypto assets documents severe momentum crashes and finds that volatility management can be useful.
- Recent crypto research finds momentum profitability varies with market-state transitions; a trend signal should not be treated as equally reliable in every regime.
- Research on crypto microstructure also highlights the risk of flexible machine-learning models overfitting when temporal separation and transaction costs are controlled.

These findings motivate testing trend-following, breakout and mean-reversion hypotheses as a diversified research set. They do not establish that any strategy is profitable on current data.

## AI author and evaluation workflow

1. Strategy Author Agent proposes one strategy from the five supported templates.
2. Strict Zod validation checks the strategy ID and the exact parameter set.
3. StrategySpecCompiler converts the proposal into the existing deterministic backtest request. Arbitrary code and free-form execution logic are never evaluated.
4. The evaluator runs a baseline, non-overlapping walk-forward validation, benchmark comparison, 1x/1.5x/2x transaction-cost stress, Monte Carlo resampling and bounded parameter-sensitivity scenarios.
5. The acceptance policy reports promising, mixed, weak or insufficient evidence. This is a research classification, not a trade approval.
6. The owner remains responsible for any later promotion. AI strategy proposals cannot create signals, mutate PAPER accounts or submit exchange orders.

## Mandatory research controls

- Signals use completed candles and fills occur no earlier than the next candle open.
- Historical candle gaps are rejected.
- Fees and slippage are included and stressed.
- Training and out-of-sample validation windows remain chronologically separated.
- Insufficient trade samples are reported as insufficient, not as a positive result.
- PAPER/DEMO only; LIVE execution remains disabled.

## Candidates for later research

The next templates worth implementing and validating are Bollinger Bands mean reversion with a trend/regime veto, Supertrend + ADX, and volatility-targeted time-series momentum. They are not part of the executable strategy library until their deterministic implementations, tests, compiler support and walk-forward evaluation are complete.
