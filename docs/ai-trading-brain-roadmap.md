# AI Trading Brain — implementation roadmap

Last updated: 2026-11-29

## Product objective

Build an owner-operated trading research and simulation workstation with a coordinated team of AI agents. It must discover and explain evidence, generate and test strategy hypotheses, validate directional candidates, and manage a virtual PAPER ledger under deterministic risk rules.

This is not an autonomous live-trading bot. AI agents never receive exchange trading credentials or real order-placement tools. Only public read-only exchange data is allowed. PAPER execution is a separate virtual ledger and always requires explicit owner action.

## Current implementation baseline

| Capability | State | Evidence in repository |
|---|---|---|
| Public read-only Spot data | Implemented | Binance, OKX, Bybit and KuCoin adapters, validation, caching, rate limits and stream services. |
| Futures liquidity intelligence | Implemented | Public Binance USD-M funding, mark/index, open interest and order-book analysis. |
| Historical market data | Implemented | Historical candles and order-book stores, provenance and query services. |
| AI market analysis | Implemented | Market, Strategy Context and Risk agents plus Critic; strict JSON, allow-lists and Trust Gate. |
| Bull/Bear debate | In progress | Optional evidence-bounded Bull Case and Bear Case roles; tests and CI verification are required. |
| Signal validation | Implemented | Deterministic LONG/SHORT candidate eligibility for manual analytical review only. |
| Account-level PAPER risk and ledger | Implemented in code | Decimal-string accounting, transaction-scoped risk checks, owner approval and virtual positions. Database deployment remains gated. |
| Backtesting and strategy evaluation | Implemented in code | Strategy backtests, benchmarks, robustness, walk-forward and regime analytics. |
| Portfolio intelligence | Implemented in code | Correlations, concentration, drawdown and stress analytics. |
| Durable AI agent memory | Not implemented | Current model runs are not saved to a dedicated durable agent journal. |
| Agent mission control / reusable agent registry | Not implemented | The current orchestrator is request-driven, not a persistent agent scheduler. |
| AI Strategy Factory | Not implemented | No guarded AI-to-strategy-spec-to-test pipeline exists yet. |
| ML retraining and model drift governance | Not implemented | No production training, calibration or drift-monitoring pipeline is connected. |
| Owner-only hosted release and Android online | Gated | Hosting, DB migrations, staging auth, CORS/WebView and deployment approvals remain open. |

## Delivery phases

### Phase 1 — AI Brain and multi-agent control

- [x] Preserve the Trust Gate, structured outputs, per-agent role constraints and Critic.
- [ ] Verify and complete optional Bull/Bear debate with evidence allow-lists and tests.
- [ ] Add an agent registry with immutable role IDs, prompt versions, permitted inputs, output schemas, timeout and budget per role.
- [ ] Add a deterministic mission orchestrator with explicit states: queued, running, completed, rejected, failed, cancelled.
- [ ] Add per-run budgets and cancellation; no hidden or automatic extra model calls.
- [ ] Add owner-facing Agent Mission Control showing role, status, timestamps, model, input provenance, output digest and safe errors.
- [ ] Add durable per-agent journals only after a database backup/restore and migration approval gate is completed.

Acceptance: every agent call has a registered role, bounded input, strict output schema, timeout and observable cost/call count; invalid or stale input fails closed; no tool access can place or simulate a real exchange order.

### Phase 2 — AI Trading Signals

- [x] Keep Market Intelligence and deterministic Signal Validation separate.
- [x] Require manual owner action before a candidate enters the PAPER approval lifecycle.
- [ ] Add explicit candidate expiry and revalidation against a fresh market snapshot.
- [ ] Add multi-timeframe evidence alignment and conflict handling without averaging away contradictions.
- [ ] Add a full signal lifecycle history: created, validated, accepted, dismissed, expired, superseded, PAPER-opened and closed.
- [ ] Show the reason for every rejected or inconclusive candidate.

Acceptance: candidates are reproducible from their source data and ruleset version; expired signals cannot be accepted; the server rejects client-created or altered candidates.

### Phase 3 — AI Strategy Factory

- [ ] AI proposes a declarative strategy specification (known indicators, conditions, exits and parameter bounds), not arbitrary code.
- [ ] Validate specs against a strict schema and a server-owned strategy DSL allow-list.
- [ ] Compile only approved DSL constructs to deterministic strategy code; forbid filesystem, network, process, environment and secret access.
- [ ] Run static checks and deterministic unit fixtures before any backtest.
- [ ] Evaluate with chronological train / validation / untouched out-of-sample periods.
- [ ] Run walk-forward, costs/slippage sensitivity, robustness and Monte Carlo tests.
- [ ] Benchmark against existing strategies and a buy-and-hold or suitable baseline.
- [ ] Store strategy version, data digest, config, results and failure reasons; require manual promotion to the PAPER-only catalog.

Acceptance: no LLM-generated arbitrary code is executed; no future data leaks into training/testing; strategies that fail out-of-sample or risk gates cannot be promoted.

### Phase 4 — PAPER Trading Intelligence

- [x] Keep virtual balances, positions and ledger separate from exchange accounts.
- [x] Use deterministic account risk and explicit owner acceptance for PAPER entry.
- [ ] Add monitored PAPER lifecycle with stale-price, missed-sync and data-source alarms.
- [ ] Add deterministic exit simulation and audit reconciliation.
- [ ] Add strategy/agent attribution to PAPER results without allowing agents to override risk policy.

Acceptance: every state change is server-authorized and transactionally audited; repeated/concurrent requests cannot duplicate a position; stale market data blocks opening and syncing with transparent statuses.

### Phase 5 — Self-Learning and agent quality

- [ ] Record forecasts/hypotheses before outcome windows begin, with timestamped evidence and versioned agent prompts.
- [ ] Resolve outcomes only after the relevant interval closes; avoid look-ahead leakage.
- [ ] Measure classification accuracy, calibration, abstention rate, disagreement quality and regime-specific failure.
- [ ] Add drift alarms and model comparisons using held-out data.
- [ ] Update prompt/agent configurations only through versioned changes and regression suites; never online self-modify production rules.
- [ ] Maintain owner-controlled memory retention, export and deletion semantics.

Acceptance: learning is evidence-based and reproducible; an agent cannot rewrite its permissions, risk rules or deployed strategy on its own.

### Phase 6 — Owner portal and Android

- [ ] Complete TOTP MFA, recovery codes, challenge/session store, shared throttle, enrollment and revocation tests.
- [ ] Complete the physical device/emulator smoke-test for offline APK.
- [ ] Choose hosting/API host only after explicit owner approval.
- [ ] Complete backup/restore and migration runbook before applying any DB migration.
- [ ] Verify owner-only auth, session revocation, exact-origin CORS and Android WebView session behavior on approved staging.
- [ ] Keep offline APK separate; any future online Android build must be separately reviewed and approved.

Acceptance: only the configured owner can access the portal; no public registration; security and device tests pass on the target host/device; deployment is separately approved.

## Shared non-negotiable gates

- Public exchange endpoints only; read-only market data; no exchange trading API keys.
- No live orders, withdrawals, leverage, private account endpoints or live execution routes.
- No LIVE mode or live-trading UI switch.
- LLM output is untrusted. Zod/schema validation, server evidence allow-lists and deterministic risk checks remain authoritative.
- No strategy may be automatically promoted by model output.
- Owner-only login, MFA, same-origin protection and session revocation are release gates.
- Do not merge to main, deploy, provision production services or apply database migrations without explicit authorization.
- The GitHub repository remains public for now; application access remains restricted to the configured owner.

## Progress reporting

Track each phase by verified acceptance criteria, not file count or aspirational percentages. A code change is not complete until type checks, relevant automated tests and required CI workflows pass. Device, deployed-host and database gates require their own direct evidence.
