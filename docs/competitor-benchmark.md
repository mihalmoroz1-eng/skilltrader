# Competitor benchmark — AI trading and agent systems

Last reviewed: 2026-11-29

This is an architecture and feature benchmark, not a proposal to install or copy complete trading bots. SkillTrader remains a native TypeScript/Node.js application with public read-only market data, an owner-only account, and a DEMO/PAPER-only trading boundary.

## Products reviewed

| Product | Relevant strengths | What SkillTrader should learn | What must not be copied/enabled |
|---|---|---|---|
| [TradingAgents](https://github.com/TauricResearch/TradingAgents) — Apache-2.0 | Specialist financial research roles, role-specific model providers, research manager, decision reports, point-in-time correctness and date-aware backtesting. | Separate research roles, evidence-grounded outputs, recorded model/config provenance, historical look-ahead controls. | Do not assume multi-agent consensus is predictive proof; do not copy code or add its provider credentials without license/security review. |
| [Hummingbot Condor](https://github.com/hummingbot/condor) — MIT | Domain-specific agents, per-agent mandates, recurring missions/ticks, journals and learnings, explicit dry-run, risk callbacks and agent-level isolation. | Agent registry, mission lifecycle, durable journal, explicit run modes, deterministic policy gate before any capability. | Condor integrates with real trading APIs and stored exchange keys. No real exchange account access, keys, execution tools or live trading are to be added to SkillTrader. |
| [Freqtrade / FreqAI](https://github.com/freqtrade/freqtrade) — GPL-3.0-only for core | Feature engineering, supervised ML training/inference, adaptive retraining, backtests and dry-run. | Versioned feature sets, scheduled offline training, explicit model evaluation and drift checks. | Do not copy GPL-licensed source into this MIT-licensed repository without a formal license decision. Use independently implemented algorithms and review dependencies. |
| [Jesse](https://github.com/jesse-ai/jesse) — MIT | Strategy development, backtests, parameter optimization, significance tests, Monte Carlo robustness and MCP workflows for AI-assisted research. | Add a strategy research workbench where every AI hypothesis is tested by deterministic engines before review. | Jesse supports paper/live trading features; no live capability is within SkillTrader scope. Use research ideas, not a wholesale runtime dependency. |

## Feature mapping to SkillTrader

| Product capability | Current SkillTrader evidence | Gap / target |
|---|---|---|
| Multi-agent market analysis | Market, Strategy Context, Risk Context and Critic agents; deterministic Trust Gate and structured evidence. | Optional Bull/Bear debate is being added; later add shared mission orchestration and role registry. |
| Bull vs Bear debate | New optional Bull Case and Bear Case model roles with evidence allow-lists; no directional action authority. | Test debate calibration and evidence coverage across market regimes. |
| Multi-venue public market data | Binance, OKX, Bybit and KuCoin public read-only Spot adapters; Binance USD-M public futures intelligence. | Expand source coverage cautiously; preserve per-source validation and provenance. |
| AI/ML adaptation | AI classification exists; deterministic indicators and historical datasets exist. | No production ML model training/retraining loop or model drift governance yet. |
| Strategy testing | Backtests, benchmark, robustness, walk-forward and regime-adaptive evaluation exist. | AI-authored strategy hypotheses and guarded generation pipeline remain to be built. |
| Portfolio and risk | Portfolio analytics and deterministic PAPER account risk engine exist. | Add agent performance attribution and durable evaluation metrics; keep policy decisions deterministic. |
| Agent memory and missions | Model prompts, run provenance and local signal review history exist. | Durable server-side per-agent journal, mission queue, lifecycle, retention and replay are not yet implemented. |
| Human confirmation | Owner explicitly accepts or dismisses a server-persisted PAPER signal candidate. | Add review queues, candidate expiry/freshness refresh and richer decision history. |
| Deployment/mobile | Offline Capacitor APK and CI build exist. | Physical device smoke-test and owner-only staged deployment/security gates remain open. |

## Architecture decisions for SkillTrader

1. **Keep the existing TypeScript domain core.** Market data normalizers, trust gates, deterministic signal validation, backtesting, portfolio calculations and PAPER ledger stay ordinary typed code. LLM output is untrusted input.
2. **Constrain agent capabilities.** Research agents receive bounded, server-derived facts and JSON contracts. They do not receive exchange secrets or order tools. A future strategy author must output a declarative strategy specification, not executable arbitrary code.
3. **Separate hypotheses from decisions.** Bull/Bear debate and specialist opinions are descriptive evidence; the Signal Validation Engine remains the deterministic source of candidate eligibility. Account Risk Engine and explicit owner approval gate PAPER state changes.
4. **Test for leakage and overfitting.** Use point-in-time data, chronological train/validation/test splits, walk-forward validation, out-of-sample results, costs/slippage, stress tests and Monte Carlo. Never promote a strategy based only on in-sample return.
5. **Treat agent memory as untrusted evidence.** Persist versioned summaries with source run IDs and hashes; memory must never override current market data, schemas, permissions or risk limits.
6. **Keep licensing clean.** SkillTrader is MIT. Reuse architecture patterns, not GPL source. Any direct dependency or code reuse requires license and security review.

## Sources

- [TradingAgents repository and architecture](https://github.com/TauricResearch/TradingAgents)
- [Condor repository](https://github.com/hummingbot/condor) and [agent runtime design](https://github.com/hummingbot/condor/blob/main/condor/agents/README.md)
- [FreqAI documentation](https://www.freqtrade.io/en/stable/freqai/) and [Freqtrade pyproject license declaration](https://github.com/freqtrade/freqtrade/blob/develop/pyproject.toml)
- [Jesse documentation](https://docs.jesse.trade/) and [Jesse repository](https://github.com/jesse-ai/jesse)
