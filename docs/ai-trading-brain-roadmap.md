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
| Bull/Bear debate | Implemented and CI-verified | Optional evidence-bounded Bull Case and Bear Case roles; the debate is isolated from the core Critic and Signal Validation. |
| Signal validation | Implemented | Deterministic LONG/SHORT candidate eligibility for manual analytical review only. |
| Account-level PAPER risk and ledger | Implemented in code | Decimal-string accounting, transaction-scoped risk checks, owner approval and virtual positions. Database deployment remains gated. |
| Backtesting and strategy evaluation | Implemented in code | Strategy backtests, benchmarks, robustness, walk-forward and regime analytics. |
| Portfolio intelligence | Implemented in code | Correlations, concentration, drawdown and stress analytics. |
| Durable AI agent memory | Not implemented | Current model runs are not saved to a dedicated durable agent journal. |
| Agent registry | Implemented | Immutable role IDs, prompt version, permitted input scope, output contract, timeout, one-call budget and explicit authority restrictions in `shared/agentRegistry.ts`. |
| Run-scoped mission lifecycle | Implemented for Market Intelligence | State machine, attempt limits, safe failure codes and per-run mission summaries in `shared/agentMissions.ts`; the UI shows successful missions for the current request only. |
| Cross-device agent protocol v1 | Contract implemented; transport not connected | Shared Zod wire schema in `shared/agentProtocol.ts` and matching Android Kotlin DTO/validator in `AgentProtocol.kt`; protocol tests added on both platforms. |
| Persistent mission queue and journal | Not implemented | No durable queue, background worker, cross-request cancellation or persisted failure journal exists. |
| AI Strategy Factory | Implemented for research-only evaluation | Guarded Strategy Author, strict four-template spec compiler, OOS Walk-Forward, benchmark, cost stress and Monte Carlo; cross-template parameter robustness and persistent catalog remain open. |
| ML retraining and model drift governance | Not implemented | No production training, calibration or drift-monitoring pipeline is connected. |
| Owner-only hosted release and Android online | Gated | Hosting, DB migrations, staging auth, CORS/WebView and deployment approvals remain open. |

## Delivery phases

### Phase 1 — AI Brain and multi-agent control

- [x] Preserve the Trust Gate, structured outputs, per-agent role constraints and Critic.
- [x] Verify and complete optional Bull/Bear debate with evidence allow-lists and tests.
- [x] Add an agent registry with immutable role IDs, prompt versions, permitted inputs, output schemas, timeout and budget per role.
- [x] Add a deterministic request-scoped mission state machine with queued, running, completed, rejected, failed and cancelled states.
- [x] Enforce one model call per mission, zero automatic retries, and a four-call base / eight-call optional debate budget.
- [x] Add current-run Agent Mission Control showing role, status, timestamps, model, source/result fingerprints and call counts.
- [ ] Add durable per-agent journals and a persistent mission queue only after database backup/restore review and explicit migration approval.
- [ ] Add real cancellation of in-flight calls and background worker scheduling; the current cancelled state is a lifecycle contract, not a persistent job scheduler.

Acceptance: every agent call has a registered role, bounded input, strict output schema, timeout and observable cost/call count; invalid or stale input fails closed; no tool access can place or simulate a real exchange order.

### Phase 1 verified delivery — 2026-11-29

Code validation was completed against commit `cac954a204ff1e1fbb7296082431a30770b298bd`.

- The registry contains seven roles: Market, Strategy Context, Risk Context, Critic, Bull Case, Bear Case and Research.
- Each role has a versioned prompt contract, an explicit input scope, a structured output contract, a maximum call budget, timeout and disabled tool/private-account/trade/PAPER/LIVE authority.
- Every successful Market Intelligence model call produces a request-scoped mission record. The state machine validates legal transitions, monotonic timestamps, a one-call budget and safe failure codes.
- Mission Control exposes the successful missions for that request only. It is not a permanent audit store; failed mission details are not durably recorded.
- Base Market Intelligence uses four model calls; an explicitly requested Bull/Bear debate uses six. Automatic retries remain disabled.

### Current branch call-budget clarification — 2026-11-30

The current `feature/market-data-intelligence` implementation in `shared/agentRegistry.ts` calculates an eight-call optional debate budget: Market + Strategy + Risk (3), Bull and Bear initial/rebuttal stages (4), and Critic (1). `MarketIntelligenceOrchestrator.test.ts` asserts eight model calls. The six-call figure above records the earlier 2026-11-29 verified delivery and does not describe the current branch implementation.

- CI: Node 22 and Node 24 success; 80 test files and 489 tests passed; production builds passed. Docker Image Smoke and Secret Scanning passed.
- Android Offline Demo APK passed build and offline-manifest verification. Artifact: `skilltrader-android-offline-demo-315` (8,397,666 bytes; SHA-256 `b008bf7cccabbae139ea2a807729392482527e2779656322682454301d7e7faa`; expires 2026-12-13).

Still outstanding in Phase 1: a persistent queue, a durable agent journal, true cancellation of in-flight work and durable capture of failed missions. No database or migration was touched to implement the request-scoped lifecycle.


### Phase 2 — AI Trading Signals

- [x] Keep Market Intelligence and deterministic Signal Validation separate.
- [x] Require manual owner action before a candidate enters the PAPER approval lifecycle.
- [ ] Add explicit candidate expiry and revalidation against a fresh market snapshot.
- [x] Add deterministic higher-timeframe evidence alignment. The server selects confirmation intervals (15m → 1h + 4h), validates freshness and candle quality, and blocks conflicts or insufficient evidence before PAPER review.
- [ ] Add a full signal lifecycle history: created, validated, accepted, dismissed, expired, superseded, PAPER-opened and closed.
- [ ] Show the reason for every rejected or inconclusive candidate.

#### Multi-timeframe delivery — 2026-11-29

The MTF gate is integrated into the owner-only Market Intelligence route. Confirmation data is fetched from public Binance Spot candles; the server, not the client, chooses the higher intervals. For a 15m primary analysis the gate checks 1h and 4h independently. Every confirmation requires fresh, ready, gap-free data with at least 50 closed candles and closed-candle EMA20/EMA50/MACD evidence. A contradictory higher timeframe rejects the candidate; neutral, stale, incomplete or missing evidence produces an inconclusive result. The UI shows the per-timeframe direction, data quality, age and digest. No additional LLM calls are made. The final candidate identifier and validation digest bind the higher-timeframe evidence.

Verified HEAD: `918920d649199309cd5d5d35c15507e9b0838346`.
- CI: Node 22 + Node 24 type checks and production builds passed; 84 test files / 514 tests passed on Node 22; the Node 24 V8 coverage run passed. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46282975571
- Docker Image Smoke: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46282975676
- Secret Scanning: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46282975640
- Android Offline Demo APK on this SHA is still running and is not included in the verification claim.

Still open: explicit expiry/revalidation against a fresh snapshot at review time, complete durable signal lifecycle history and a full reason UX for all rejected/inconclusive paths. No DB migrations or deployment were performed.

Acceptance: candidates are reproducible from their source data and ruleset version; expired signals cannot be accepted; the server rejects client-created or altered candidates.

### Phase 3 — AI Strategy Factory

- [x] Add a dedicated Strategy Author Agent with one model call, zero retries, no tools, no private-account data and no signal/PAPER/LIVE authority.
- [x] Define a strict versioned Zod contract and allow-list exactly four deterministic strategy templates already supported by the backtest engine: EMA crossover, RSI mean reversion, MACD momentum and breakout.
- [x] Reject unknown fields, parameters that do not belong to the selected template, out-of-range values and inconsistent fast/slow or RSI thresholds.
- [x] Add a server-side compiler that maps the accepted specification and owner-supplied execution limits into the canonical backtest request; no model-generated source code is evaluated.
- [x] Add owner-authenticated `strategyFactory.propose` API and a strategy-draft panel in the historical backtest UI. The owner can inspect the hypothesis, entry/exit descriptions, numeric parameters and provenance, then explicitly apply parameters to the existing backtest form.
- [x] Add a server-side owner-authenticated evaluation flow combining baseline backtest, non-overlapping chronological OOS Walk-Forward windows, Buy & Hold/risk-matched/cash benchmarks, 1x/1.5x/2x fee-and-slippage sensitivity and deterministic moving-block Monte Carlo bootstrap.
- [x] Add an evaluation report to the owner UI with OOS returns/drawdown, benchmark delta, cost stress, Monte Carlo ranges and research assessment. The owner must start evaluation explicitly after loading at least 800 contiguous candles (500 training + three non-overlapping 100-candle OOS windows).
- [x] Add unit tests for all four templates, malicious/unknown fields, invalid parameter combinations, model-call budget, anonymous route denial, OOS windows, data gaps, insufficient samples and deterministic Monte Carlo reproducibility.
- [x] Add bounded one-factor parameter sensitivity for all four templates. Up to six neighboring variants per template are evaluated on the same chronological OOS windows, with training history used only for indicator warm-up. No variant is fitted, ranked, selected or automatically promoted.
- [x] Add versioned predeclared research-screen policy v1 with fixed OOS sample, window, return, drawdown, cost-stress, Monte Carlo and parameter-sensitivity checks. The policy is fixed before each evaluation and never fitted to that evaluation sample.
- [ ] Independently calibrate and review the policy thresholds on separate historical periods and holdout data. Current v1 thresholds are engineering guardrails, not statistically calibrated investment criteria.
- [ ] Persist strategy version, data digest, configuration, results and failure reasons; require explicit owner promotion to the PAPER-only catalog.

#### Verified implementation — 2026-11-29

The Strategy Factory, integrated research evaluation and cross-template parameter sensitivity are implemented on `feature/market-data-intelligence`. Verified code HEAD: `7362b4a63495207028fa16a6853f4db2a15dc53c`.

- CI on code HEAD: Node 22 and Node 24 type checks and production builds passed; 84 test files / 515 tests passed on Node 22; the independent Node 24 V8 coverage run passed. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46283561336
- Docker Image Smoke: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46283561297
- Secret Scanning: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46283561360
- Android Offline Demo APK: success on the same code HEAD. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46283561319 . It remains an offline demo, not an online client or public release.

Current limitations: the existing Walk-Forward engine reports training diagnostics and independent validation windows; it does not fit or optimize parameters in the training window. The parameter sensitivity test is a bounded one-factor perturbation, not a parameter search or a statistical proof of robustness. Monte Carlo is a reproducible moving-block resampling of historical closed-trade returns, not a future forecast. The v1 research-screen thresholds are fixed engineering guardrails and are not statistically calibrated; independent threshold calibration and a persistent strategy catalog remain outstanding. The output always sets `executionEligible=false`, `paperMutationEligible=false` and `promotionEligible=false`. No database, migrations, deployment or trading credentials were touched.

Acceptance: no LLM-generated arbitrary code is executed; no future data leaks into training/testing; strategies that fail out-of-sample or risk gates cannot be promoted.

### Strategy Factory acceptance screen v1 — implementation

Code HEAD: `e3ed66d6df5b283a8155c5cd2864f993ec6a86ce`.

The owner-facing evaluation report now includes a deterministic, versioned `strategy-screen-v1.0.0` policy. It applies the following fixed checks:

- At least 30 closed OOS trades and at least three non-overlapping OOS windows.
- At least two thirds of OOS windows positive, calculated with an integer window-count comparison to avoid percentage-rounding errors.
- Positive median OOS return after the configured costs; worst OOS drawdown no greater than 30%.
- Positive median OOS return in the worst of the 1x / 1.5x / 2x fee-and-slippage scenarios.
- At least 30 closed trades in the moving-block Monte Carlo sample and positive median resampled return.
- At least 50% of bounded neighboring parameter variants with positive median OOS return; worst variant drawdown no greater than 30%.

The policy emits `screening_passed`, `screening_failed` or `insufficient_evidence`, with a reason for every check. The UI now shows observed values and thresholds. The interactive evaluation uses three OOS windows and requires at least 800 candles (500 training + 3 × 100 validation candles).

**Strict boundary:** a pass is a research-screen result only. It never sets execution, PAPER mutation or promotion eligibility to true; no catalog write, signal creation, account change or order execution occurs. Thresholds are predeclared but not statistically calibrated. Calibration must use separate historical/holdout data and must not be fitted to the strategy evaluation sample.

Verification on this code HEAD:
- CI: Node 22 tests, Node 22/24 type checks and production builds passed; Node 24 V8 coverage passed. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46285304155
- Docker Image Smoke: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46285304108
- Secret Scanning: success. https://github.com/mihalmoroz1-eng/skilltrader/actions/runs/46285311203
- Android Offline Demo APK: was still running when this note was prepared. Any result must be checked separately; this is not an online Android client or public release.

No database schema, migrations, production services or exchange credentials were changed.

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

### Cross-device agent protocol v1 — contract implementation

The first versioned wire contract is defined in `shared/agentProtocol.ts` and mirrored by Android data classes and validation in `android/.../AgentProtocol.kt`.

Supported message types:
- `mission.dispatch`: mission identity, registered agent role, prompt version, source digest, deadline, bounded model-call budget and JSON input.
- `mission.result`: terminal status, result digest or a safe failure code.
- `mission.cancel`: owner-requested cancellation only.
- `device.heartbeat`: capability flags and optional coarse resource information.

Both implementations enforce protocol version 1, UUID message/correlation IDs, registered agent IDs, SHA-256 digests, bounded deadlines/TTL, clock-skew tolerance and a 64 KiB message ceiling. Unknown fields are rejected by the TypeScript Zod schema. The protocol contains no exchange credentials, private-account access or live-order command.

Tests were added in `server/market-intelligence/tests/AgentProtocol.test.ts` and `android/app/src/test/java/com/skilltrader/demo/ai/AgentProtocolTest.kt`.

Android now has `AgentProtocolJsonCodec.kt`, which maps its typed DTOs to the canonical flat-envelope JSON shape (`type` plus nested `body`) and normalizes enum values to the TypeScript wire strings. Instrumentation tests in `AgentProtocolJsonCodecTest.kt` verify dispatch, optional-field omission and stable heartbeat capability ordering.

**Important boundary:** this is a validated contract, not a connected device bridge. Serialization parity fixtures, authenticated peer pairing, encrypted transport, replay/idempotency storage, message routing, queue integration and physical-device tests remain outstanding. Do not send sensitive data over a network until those controls are implemented and reviewed. Android currently validates a typed DTO; the transport JSON serializer is not wired to the bridge yet.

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
