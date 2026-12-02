# SkillTrader — AI Trading Research & PAPER Workstation

> **SkillTrader — исследовательская платформа для анализа крипторынка, AI-аналитики и безопасной проверки торговых идей без реальных ордеров.**

SkillTrader объединяет рыночные данные из публичных API бирж, технический анализ, специализированных AI-агентов, тестирование стратегий на исторических данных и виртуальный PAPER-портфель. Проект предназначен для изучения рынка, проверки гипотез и оценки рисков до принятия человеком каких-либо решений.

**Главное назначение:** дать владельцу единое рабочее место, в котором можно наблюдать за рынком, получать структурированный анализ AI-агентов, сравнивать торговые стратегии и проверять сценарии на виртуальном счёте — без передачи биржевых торговых ключей и без риска отправить реальный ордер.

### Что входит в SkillTrader

- **Market Intelligence:** публичные рыночные данные Spot и контекст Futures от Binance, OKX, Bybit и KuCoin.
- **AI Trading Brain:** специализированные роли Market, Strategy, Risk, Critic, Bull, Bear, Research и Strategy Author. Локальный inference предусмотрен через Ollama: DeepSeek-R1:8b и Qwen3:8b.
- **Strategy Factory и Backtesting:** исследование стратегий, исторические тесты, walk-forward и стресс-анализ.
- **Signal Review:** проверка аналитических кандидатов; сигнал не является приказом на сделку.
- **PAPER:** виртуальный портфель с детерминированными ограничениями риска и журналом операций.
- **Android:** отдельная офлайн DEMO-сборка для знакомства с интерфейсом.

### Скриншоты и демонстрация

**Рабочее пространство на компьютере**

![SkillTrader — desktop screenshot](docs/demo/desktop.png)

**Мобильный интерфейс**

![SkillTrader — mobile screenshot](docs/demo/mobile.png)

[▶ Открыть демонстрационный ролик SkillTrader (MP4)](skill-trader-presentation.mp4)

**Актуальная запись интерфейса:** создаётся автоматически в GitHub Actions на облачном Linux runner (Ubuntu). Локальный компьютер и Windows не требуются. После успешного запуска файл появится в `docs/demo/skilltrader-offline-demo.webm`, а копия будет доступна в Artifacts соответствующего запуска. Сценарий записи: [scripts/record-demo.py](scripts/record-demo.py); workflow: [Record SkillTrader DEMO video](.github/workflows/record-demo-video.yml).

> Это автономный DEMO-режим: синтетические данные; серверный Market Intelligence, Ollama и серверный PAPER-контур в этой сборке отключены; LIVE выключен.


**Trading boundary:** DEMO and PAPER only. Exchange integrations are public-data/read-only. The application does not store exchange trading keys, query private exchange accounts, submit real exchange orders, withdraw funds, or provide a LIVE trading mode.

The repository is currently public. The application workspace is designed for one configured owner only: no public registration, invitations or multi-user beta.

## Product modes

| Mode | Purpose | Data / execution boundary |
|---|---|---|
| Synthetic DEMO | Learn risk, position arithmetic, candles and Monte Carlo scenarios. | Synthetic prices and local browser state; not exchange data and not a real account. |
| Market Intelligence | Inspect live public Spot market data and futures liquidity context. | Public read-only endpoints; no exchange credentials or order capability. |
| AI Research | Run structured agent analysis and optional Bull/Bear debate. | Server-calculated facts, strict JSON contracts, evidence allow-lists and a data Trust Gate. AI output is not an executable instruction. |
| Signal Review | Evaluate whether a directional technical hypothesis is eligible for human review. | Separate deterministic validator; candidate is not an order or an approval to trade. |
| PAPER | Maintain a virtual account, approve a candidate, and simulate virtual positions under deterministic account risk rules. | Isolated virtual ledger; explicit owner actions; no exchange order is submitted. |
| Android Offline Demo | Installable Android demonstration build. | Offline-only package; online AI/account connectivity is disabled in this build. |

## Implemented capabilities

### Public market data and market intelligence

- Spot public-data adapters for Binance, OKX, Bybit and KuCoin, with normalized candle contracts, validation, caching, rate limits and data-quality checks.
- Market stream services using exchange WebSocket providers and a protected server stream.
- Binance USD-M public futures context: order-book depth, spread, funding, mark/index basis and open interest.
- Historical candle ingestion/query and historical order-book capture/analysis.
- Deterministic indicators and market-regime classification.

### AI agents and trading research

- Market Agent — descriptive structure and momentum classification.
- Strategy Context Agent — technical context classification.
- Risk Context Agent — descriptive volatility/risk evidence classification.
- Critic Agent — cross-checks structured outputs and server evidence.
- Optional Bull Case Agent and Bear Case Agent — compare opposing technical hypotheses against one server-derived evidence set. This adds two model calls and is enabled explicitly by the owner.
- Research Agent — read-only qualitative review of validated Spot and Futures facts.
- Deterministic Signal Validation Engine — may produce a directional candidate for manual analytical review; it does not generate an exchange order.
- Every agent is governed by a central registry with immutable role IDs, prompt versions, permitted input scope, output contract, timeout and a one-call budget; tool, private-account, signal, PAPER-mutation and LIVE-execution authorities are disabled.
- Each Market Intelligence run records successful request-scoped agent missions with status, model, call count, timestamps and SHA-256 input/output fingerprints. The owner-facing Mission Control panel shows this audit summary.

**Important:** specialist roles currently use the same configured model. Separate prompts do not constitute independent model-provider verification. No agent can override deterministic account risk rules or invoke exchange trading operations.

### Strategy, historical and portfolio research

- Deterministic EMA Crossover, RSI Mean Reversion, MACD Momentum and Breakout backtests.
- Strategy benchmarks, robustness and cost-sensitivity analysis.
- Walk-forward validation and market-regime performance analysis.
- Owner-only AI Strategy Factory: proposes a strict allow-listed strategy specification and evaluates it with chronological OOS folds, cost stress, moving-block Monte Carlo and bounded parameter sensitivity.
- Versioned Strategy Factory research-screen v1 with fixed predeclared checks for OOS sample size, returns, drawdown, costs and parameter robustness. A pass is research-only and never authorizes promotion, PAPER mutation or execution.
- Historical futures liquidity coverage and execution-impact simulation using public order-book snapshots.
- Portfolio correlation, concentration, drawdown and stress analytics.

These are research and simulation tools. Historical results do not guarantee future performance. Backtests must be evaluated with chronological out-of-sample data, fees, slippage and realistic assumptions.

### PAPER execution and risk

- Owner-initialized virtual account with configurable risk settings.
- Explicit accept/dismiss decision for server-persisted candidate records.
- Deterministic account-level sizing and checks for per-trade risk, daily loss, gross exposure, position count and instrument rules.
- Virtual position open/close/sync operations, with audit events and decimal-string accounting.

PAPER position management is not a guaranteed exchange fill simulation. In the current design, stop/target checks require an explicit sync request; a delayed sync may close at the later public mark price rather than the threshold price.

### Synthetic learning terminal and educational AI

The synthetic terminal remains separate from public market intelligence. It includes configurable educational instruments and position levels, risk arithmetic, a Monte Carlo scenario fan, local drafts and a browser-local journal. The educational AI pipeline explains only the synthetic scenario; it is not the Market Intelligence agent team.

## AI Trading Brain — planned extensions

The following are planned, not complete product claims:

- Persistent per-agent memory and a durable server-side run journal.
- Durable per-agent memory and persistent server-side mission history.
- Background mission queue, worker scheduling, and cancellation of in-flight missions across requests.
- Persistent Strategy Catalog with versioned specifications, prompt and data digests, evaluation results and failure reasons; promotion must remain a separate owner-controlled PAPER-only action.
- Independent calibration and review of research-screen thresholds using historical periods that are separate from the strategy evaluation sample.
- Supervised ML training/retraining, calibration and drift evaluation.
- Versioned forecast/outcome evaluation for every agent and prompt.
- Multi-source news/macro/on-chain research after source provenance, prompt-injection isolation and quality gates are designed.

See [AI Trading Brain roadmap](docs/ai-trading-brain-roadmap.md) and [competitor benchmark](docs/competitor-benchmark.md).

## Architecture map

| Area | Key paths |
|---|---|
| Web client | `client/src` — React UI, market panels, charts, portfolio and PAPER views. |
| Server API | `server/routers.ts`, `server/_core` — Express, tRPC, authentication and service composition. |
| Market data | `server/market-data`, `shared/marketData.ts` — adapters, validators, indicators, stream services and contracts. |
| Futures intelligence | `server/futures-intelligence`, `shared/futuresIntelligence.ts`. |
| AI market intelligence | `server/market-intelligence`, `server/research-agent`, `server/agent-control`, `shared/marketIntelligence.ts`, `shared/researchAgent.ts`, `shared/agentRegistry.ts`, `shared/agentMissions.ts`. |
| Signal validation | `server/signal-validation`, `shared/signalValidation.ts`. |
| Backtesting and strategies | `server/backtesting`, `shared/backtest.ts`. |
| PAPER and account risk | `server/paper-execution`, `server/account-risk`, `shared/paperExecution.ts`, `shared/accountRisk.ts`. |
| Portfolio research | `server/portfolio-intelligence`, `shared/portfolioIntelligence.ts`. |
| Database schema/migrations | `drizzle/schema.ts`, `drizzle/*.sql`. |
| Android | `android/` — Kotlin, Jetpack Compose, Room, local JSON and Google Mobile Ads/UMP. |
| Engineering documentation | `docs/`, `TODO.md`, `plan.md`. |

## Technology

- Node.js 22+, TypeScript 5.9, pnpm 10.
- React 19, Vite 7, Tailwind CSS 4.
- Express 4, tRPC 11, Zod 4.
- Drizzle ORM and MySQL 2 driver for persistent services.
- Vitest 2 for unit, integration and route-level tests.
- Kotlin 2.3.20, Jetpack Compose, Room 2.8.5 and Android Gradle Plugin 8.13.0 for native Android packaging.

## Local development

Install the pinned dependencies:

```bash
pnpm install
```

Run the backend and web client in development mode:

```bash
pnpm dev
```

The full server requires a valid environment configuration. Owner authentication uses `SKILL_TRADER_ADMIN_EMAIL`, `SKILL_TRADER_ADMIN_PASSWORD_HASH` and a dedicated `AUTH_SESSION_SECRET`; database-backed services require `DATABASE_URL`. Administrator MFA additionally requires `ADMIN_MFA_ENCRYPTION_KEY`, a canonical Base64-encoded 32-byte key. Generate one with `node --input-type=module -e 'import { randomBytes } from "node:crypto"; console.log(randomBytes(32).toString("base64"));'` and store it only in the server secret manager. AI analysis also requires the configured server-side model provider. Do not put credentials in the client or commit them to Git.

**Demo mode without a database.** When `DATABASE_URL` is not configured outside production, the administrator login still works for local demonstration: login throttling and admin sessions stay in process memory (lost on restart, not shared between instances) and MFA is reported as unavailable instead of blocking sign-in. The server logs an `admin_auth_demo_mode` warning at startup. The mode is unavailable when `NODE_ENV=production`: without `DATABASE_URL` the login throttler, session store and MFA fail closed, and the server logs `admin_auth_unavailable`. Any shared or production deployment must configure `DATABASE_URL` so throttling, sessions and MFA use persistent storage.

The static client can be run separately:

```bash
pnpm dev:static
```

Static mode serves the front end only; server-side AI, protected APIs and database-backed features are unavailable.

## Quality checks

```bash
pnpm check
pnpm lint
pnpm test
pnpm build
```

`pnpm lint` runs ESLint with the typescript-eslint recommended set plus `no-floating-promises` for production sources; CI runs it next to the type check.

Do not treat a source change as complete until type checks, relevant automated tests and required GitHub Actions checks pass. An offline APK build does not prove online backend, Android session, or deployed-host functionality.

## Security and release status

- A single configured owner account is the target access model. There is no public registration.
- Password verification uses scrypt; administrator sessions have server-side revocation records and shared login throttling.
- MFA implementation is in progress: RFC 6238 TOTP, AES-256-GCM secret encryption, password-then-TOTP login challenges, and hashed single-use recovery codes are present. Enrollment/recovery UI and server integration are partial; see the MFA design document for remaining acceptance gates.
- Database migrations for administrator sessions, login throttling, MFA state, and recovery codes are present in the repository but have not been applied to a production database.
- Hosting, database provisioning, restore-tested backups, deployed authentication and physical Android device smoke tests are separate release gates.
- The Android demo build is offline-only.
- No LIVE trading route, exchange trading key, private exchange account API or real order submission is in scope.

Read [Private single-owner release](docs/private-single-owner-release.md), [MFA design](docs/admin-mfa-design.md), [PAPER execution](docs/paper-execution.md), [AI Market Intelligence](docs/ai-market-intelligence.md), [Signal Validation](docs/signal-validation-engine.md) and the [backend staging readiness audit](docs/backend-staging-readiness-audit.md) before any hosted release.

## Screenshots and demo

The screenshots and MP4 presentation are embedded in the Russian project overview near the top of this README.

## Contributing and license

Read [CONTRIBUTING.md](CONTRIBUTING.md), [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md). SkillTrader is licensed under the MIT License.

Competitor projects are research references only. Their architecture patterns may inspire independently implemented features, but source code and dependencies are not copied automatically. In particular, GPL-licensed code must not be incorporated without an explicit licensing review.
