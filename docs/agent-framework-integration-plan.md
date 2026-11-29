# Open-source agent framework integration plan

## Policy

SkillTrade uses free, self-hosted, open-source components only. Framework licenses do not make hosted inference, hosted observability, GPU compute, or cloud hosting free. Runtime configuration must never silently switch to a paid provider. Local Ollama remains the default inference endpoint for DeepSeek-R1:8b and Qwen3:8b.

This document defines the integration boundary. Listing a framework here does not mean its runtime has already been installed or activated.

## Selected components

| Component | License target | Role in SkillTrade | Integration boundary | Status |
|---|---|---|---|---|
| LangGraph.js | MIT | Primary workflow orchestration for stateful agent missions | TypeScript backend; preserve existing deterministic orchestrator until parity tests pass | Planned |
| Microsoft Agent Framework | MIT | Optional alternative orchestration adapter and interoperability evaluation | Do not run as a second primary orchestrator; evaluate behind the same mission contract | Planned |
| Pydantic AI | MIT | Python research workers with typed inputs/outputs and validation | Separate Python worker process; JSON over authenticated localhost/private channel | Planned |
| smolagents | Apache-2.0 | Sandboxed, bounded research/code-analysis tasks | Separate worker; no unrestricted shell, network, filesystem, or exchange tools | Planned |
| Qlib | MIT | Quantitative research, feature evaluation and historical experiments | Offline research pipeline; outputs candidate metrics/artifacts only | Planned |
| FinRL | MIT | Reinforcement-learning research experiments | Offline research pipeline; no exchange execution or live account access | Planned |
| Ollama | MIT | Local model runtime | OpenAI-compatible local endpoint; no paid fallback | Configured in backend; local model downloads remain user-managed |

License targets must be rechecked against the exact pinned release and all transitive dependencies before adding them to a distributable build. Hosted products associated with any framework are out of scope unless they have a verifiably free, no-card tier and explicit owner approval.

## Runtime architecture

- TypeScript backend remains the system of record for owner authorization, agent mission lifecycle, audit events, market-data provenance, signal validation, Risk Engine and PAPER accounting.
- LangGraph.js may orchestrate bounded workflows, but it cannot bypass the existing mission registry, budgets, deadlines, cancellation, output schemas or owner controls.
- Python workers are optional research processes. They receive only explicitly allow-listed, public or synthetic datasets and return versioned JSON results.
- PostgreSQL remains the durable store for missions, approved memory and audit history. Framework-specific in-memory state is not authoritative.
- DeepSeek-R1:8b remains the primary local model; Qwen3:8b remains the independent Critic model. Model routing stays explicit and allow-listed.
- Observability uses self-hosted logs/metrics and open standards. No mandatory paid tracing SaaS.

## Security invariants

1. Agents have no exchange credentials and no private account-data access.
2. Agents cannot place, amend or cancel exchange orders.
3. Agents cannot enable LIVE mode, modify risk limits, or mutate PAPER balances directly.
4. Qlib/FinRL experiments run on historical or synthetic data and cannot execute strategies against live accounts.
5. Code-executing agents must run in an isolated, resource-limited sandbox. Never treat a Python executor's best-effort restrictions as a security boundary.
6. Every worker request has an owner scope, correlation ID, input digest, deadline, bounded output size and schema version.
7. Reject invalid, stale, oversized or provenance-free worker results.
8. No automatic paid-provider fallback; unavailable local models produce a visible error.
9. No production deployment, database migration, PR merge or LIVE activation without separate explicit approval.

## Integration sequence

### Phase 1 — Contracts and evaluation
- Define a versioned JSON worker contract and typed result envelopes.
- Add contract tests for malformed output, timeout, cancellation, duplicate requests, owner isolation and budget exhaustion.
- Add benchmark fixtures using deterministic synthetic/historical datasets.
- Keep existing TypeScript agents as the baseline.

### Phase 2 — TypeScript orchestration
- Prototype LangGraph.js around one non-trading research workflow.
- Compare its behavior with the existing orchestrator.
- Require parity tests for ordering, retries (zero by default), cancellation, deadlines, persistence and audit.
- Do not migrate the production path until tests and resource measurements pass.

### Phase 3 — Python worker bridge
- Add a minimal Python 3.12+ worker service with pinned dependencies and a locked environment.
- Integrate Pydantic AI first for typed research outputs.
- Add smolagents only for a narrowly sandboxed, non-executing research task.
- Use local Ollama only; do not add paid inference providers.

### Phase 4 — Quant research
- Evaluate Qlib first for historical data/feature research.
- Evaluate FinRL separately for offline reinforcement-learning experiments.
- Validate dataset leakage, train/test separation, walk-forward evaluation, fees, slippage, survivorship bias and reproducibility.
- Candidate strategies must pass the existing deterministic validation and PAPER pipeline.

### Phase 5 — Alternative framework evaluation
- Evaluate Microsoft Agent Framework against the same worker and mission contracts.
- Select one primary orchestrator based on reliability, testability, resource use and maintenance burden.
- Avoid duplicate orchestration stacks in production.

## Acceptance criteria

- All dependencies are pinned and their exact licenses reviewed.
- No paid API, paid hosted control plane, trial subscription or card requirement.
- Existing Node.js CI, Android build and Docker smoke tests remain green.
- Python worker has independent unit tests and security tests.
- Timeouts, memory/CPU limits, output limits and cancellation are enforced.
- No agent can bypass deterministic signal validation, Risk Engine or PAPER controls.
- Benchmarks report latency, peak memory, model, dataset digest and evaluation version.
- The existing implementation remains available as a rollback path until the new path passes acceptance.

## Current implementation status

The repository currently has a TypeScript agent registry, bounded mission contracts, Ollama model routing, DeepSeek primary model and Qwen Critic routing. The shared versioned worker protocol (`shared/agentWorkerContract.ts`) and authenticated loopback-only Node bridge (`server/agent-control/AgentWorkerBridge.ts`) are implemented with five focused security/contract tests. This is transport groundwork only: no Python worker process, Pydantic AI agent, smolagents agent, LangGraph.js graph, Microsoft Agent Framework adapter, Qlib pipeline or FinRL experiment is yet runtime-connected. Framework dependencies are deliberately not added until their lockfiles can be generated and license/transitive-dependency checks can run; do not mark them complete based on this bridge.
