# Instagram reference evaluation — AI model routing and channel breakout

Date reviewed: 2026-11-30

This note records reusable engineering ideas visible in the two supplied video captures. It does not treat promotional claims, screenshots of profits, or a narrated trading example as verified performance evidence.

## 1. AI model API aggregator shown in the first clip

The clip demonstrates an OpenAI-compatible API gateway that presents several model families behind one API key and model selector. The visible service is APInex (apinex.bond).

### Useful architectural idea

Keep model-provider routing behind a narrow, OpenAI-compatible provider interface. The existing SkillTrade backend already has a provider boundary and local Ollama routing. A future provider adapter could be evaluated without coupling agent roles to a specific vendor:

- explicit provider allow-list and model allow-list;
- one provider configuration per deployment, selected by the owner;
- secrets stored only in backend environment/secret storage, never in Android, browser code, logs, or agent memory;
- strict timeouts, token budgets, rate limits, response validation and cost ceilings;
- no silent provider fallback;
- agent output remains untrusted research and cannot change PAPER balances, risk limits, approvals or execution mode.

### APInex decision: research only; do not connect now

The service advertises an OpenAI-compatible API and a free-model catalogue. However, a third-party ScamAdviser scan currently assigns it a very low trust score and recommends caution. That score is an automated risk signal, not proof of fraud. The service would receive prompts and any context sent to its API, and its published free allowances/pricing can change.

Therefore:
- do not create an account or send funds for this integration;
- do not paste a GitHub, exchange, or production API key into it;
- do not send private repository content, user data, agent memory, or credentials;
- retain Ollama (DeepSeek-R1:8b + Qwen critic) as the default free/local inference route;
- reconsider a cloud aggregator only after independent legal-entity, terms, privacy, retention, security and uptime review, with synthetic test prompts and a dedicated low-privilege key.

The useful takeaway is the provider abstraction, not a dependency on this particular service.

## 2. Trading method shown in the second clip

The visible chart sequence suggests a channel-breakout method using:

- a Highest High / Lowest Low channel (Donchian-style range);
- entries after a breakout of the channel;
- directional filtering (the clip describes taking sells below the channel);
- ATR as a measure of average candle range/volatility;
- position sizing from a fixed account-risk budget;
- a stated 2% risk-per-trade rule in the clip.

The displayed profit sequence (including a stated +23% example) is a creator's illustration, not an independently reproduced backtest. No reliable sample size, complete trade log, spread/commission assumptions, slippage, instrument specification, or out-of-sample results are visible. Do not use those returns as a forecast or as evidence of profitability.

### What SkillTrade already has

The repository already contains:
- a close-confirmed range-breakout strategy (server/backtesting/strategies/BreakoutStrategy.ts);
- a shared historical execution engine with next-candle-open fills, fees, slippage, stop/target handling and executionEligible: false;
- ATR calculation in server/market-data/core/TechnicalIndicators.ts;
- configurable risk budget, stop-loss and take-profit in the backtest request contract;
- walk-forward validation and strategy robustness tooling.

The existing breakout implementation is related to the video concept but is not an exact reproduction: it uses a configurable percentage/basis-point breakout buffer and the shared engine's fixed stop/target distances. It does not yet implement the video's complete ATR-based position/stop logic.

### Safe implementation plan

1. Add a separately named Donchian + ATR research strategy; do not silently change the existing breakout strategy's historical behavior.
2. Define the channel from completed prior candles only. A signal is confirmed on candle close and may fill no earlier than the next candle open.
3. Calculate ATR using Wilder's method from OHLC data. Reject invalid candles and insufficient warm-up history.
4. Make ATR stop distance and risk budget explicit parameters. Derive quantity from account equity × risk fraction ÷ stop distance, then cap notional exposure and apply fees/slippage.
5. Prevent look-ahead bias, including in channel bands, ATR warm-up and any volatility filter.
6. Test gaps, wick-only breaks, same-candle stop/target ambiguity, long/short symmetry, zero/invalid ATR, fee/slippage effects, and future-candle invariance.
7. Compare it against the existing breakout strategy using identical historical data, fees, slippage and walk-forward windows. Report drawdown, profit factor, expectancy, trade count and out-of-sample stability.
8. Keep it research-only until those tests and review pass. Never enable LIVE execution from an AI or strategy result.

### Risk policy

The video states 2% risk per trade. That is a source observation, not an approved SkillTrade default. Keep the app's existing conservative risk controls and make any higher risk level an explicit, owner-approved PAPER experiment. Risk sizing is not the same as notional exposure: leverage, gaps, fees and correlated positions can make realized loss exceed the planned amount.


### Implementation added to the working branch

The separate `donchian_atr` strategy is now connected to the shared backtest runner and strict request schema.

- Configurable Donchian lookback, Wilder ATR period, ATR stop multiplier, minimum stop distance and breakout buffer.
- Channel boundaries use only preceding completed candles; the current candle must close beyond the buffered range.
- The ATR stop distance is sampled at the closed signal candle and applied at the next candle open.
- Position quantity is sized from equity × configured risk fraction ÷ stop distance, with notional exposure capped at 1x equity.
- Existing fixed-stop strategies retain their previous stop behavior.
- Results remain historical simulation only with `executionEligible: false`.

The focused strategy and shared-engine tests were added. CI, Android build and container smoke-test runs were started for the updated branch; their final results must be checked before calling the implementation verified. The web/mobile strategy selector and portfolio-wide comparison are not yet confirmed as wired to this new option.

## 3. Acceptance criteria before production use

- Deterministic unit tests and backtest fixtures pass.
- No look-ahead or data leakage.
- Realistic instrument tick/lot rules, fees and slippage are included.
- Walk-forward and regime-separated results are reported; no cherry-picked date range.
- Results are clearly marked research/PAPER and executionEligible: false.
- No exchange credentials, LIVE orders, deployment, PR merge or main-branch changes are introduced by this work.

## References

- APInex public service and model catalogue: https://apinex.bond/
- APInex pricing/free-model claims: https://apinex.bond/pricing
- Third-party automated domain risk assessment: https://www.scamadviser.com/check-website/apinex.bond
- TradingView explanation of channel breakout mechanics: https://www.tradingview.com/support/solutions/43000599828-channel-breakout-strategy/
