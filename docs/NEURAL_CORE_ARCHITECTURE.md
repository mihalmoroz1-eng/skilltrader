# SkillTrade Neural Core — Architecture

Status: proposed implementation baseline
Reference: DeepSeek AI `dsh-superagent-prototype` (MIT research prototype)
Target branch: `feature/market-data-intelligence`

## 1. Product boundary

SkillTrade Neural Core is an independent, local-first agent runtime for SkillTrade. It is not part of WOLF and must not import, depend on, or reuse WOLF-specific code, names, credentials, services, or infrastructure.

The DeepSeek repository is an architectural reference only. Do not vendor its source or depend on DeepSeek Harness packages. The upstream project describes itself as research code, not production-ready software, and its package depends on the DeepSeek Harness runtime. Reimplement the useful domain patterns behind SkillTrade-owned interfaces.

Trading boundary remains unchanged: public market data only; DEMO/PAPER only; no exchange trading keys, private account access, real order submission, withdrawals, or LIVE trading.

## 2. Design goals

- Local-first operation; network access is optional and explicitly scoped.
- PC and Android are separate runtimes with a versioned, authenticated bridge.
- Agents are replaceable workers behind a stable interface.
- Durable task state survives process restarts.
- Human approval is required for consequential actions.
- Model output is untrusted input and never directly authorizes an action.
- Deterministic validators own risk, permissions, and trading boundaries.
- Keep the system usable on a 16 GB RAM, Intel Core i5-1155G7, Iris Xe PC; avoid requiring a discrete GPU.

## 3. Runtime architecture

```text
Desktop / Android UI
        |
   Local API facade
        |
   Supervisor / Orchestrator
   |        |         |
 Intake   Scheduler  Policy Gate
   |        |         |
 Task Store / Event Journal / Outbox
        |
   Agent Session Manager
   |        |         |
 Market   Strategy   Research
 Bull     Bear       Critic
 Risk     Memory/RAG
        |
 Model Router
 |        |          |
 Local LLM  Remote provider adapter (optional)  Deterministic tools
        |
 Evidence + Result Validator
        |
 Human review queue / read-only result
```

The orchestrator owns task lifecycle and durable state. Workers receive bounded task context and return typed reports. Workers cannot directly mutate account state, exchange state, permissions, or the task store.

## 4. Core domain contracts

### Task

- `id`: UUID
- `status`: queued | assessing | running | waiting_for_human | completed | failed | cancelled
- `source`: local_ui | scheduled_rule | approved_connector
- `objective`: bounded natural-language request
- `created_at`, `updated_at`
- `policy_snapshot_id`
- `attempt`, `max_attempts`
- `result_ref`, `failure_code`

### AgentReport

- `task_id`, `agent_id`, `run_id`
- `status`: complete | needs_input | blocked | failed
- `summary`
- `claims[]`: claim, evidence references, confidence, limitations
- `artifacts[]`
- `proposed_actions[]` (proposals only; never executed implicitly)

### Policy

Policy is evaluated by deterministic code before scheduling and again before applying any side effect. Initial policy defaults to deny for network writes, shell execution, file deletion, credential access, exchange account access, and any real trading action.

## 5. Inspired patterns from dsh-superagent

Adopt the concepts, not the DSH runtime:

- Engine: a single authoritative writer for task state.
- Assessor: classifies incoming requests and decides whether they are eligible.
- Executor: runs isolated, bounded worker sessions.
- Effects/outbox: records external work transactionally, then performs it after commit.
- Policy: explicit allow-lists and capability checks.
- Human attention queue: show only decisions, blockers, failures, and completed results.

Do not copy the upstream DSH-specific class names or package dependencies into runtime code.

## 6. Storage and recovery

Start with SQLite on each device. Use migrations and foreign keys. Persist tasks, task events, agent runs, reports, evidence references, policy versions, and outbox items.

Use a transactional outbox: state transition and pending effect are committed together; an effect is marked delivered only after acknowledgement. Effects must be idempotent and carry stable IDs. On startup, recover interrupted runs as resumable or failed according to their last durable checkpoint.

The PC and Android stores are independent. The bridge synchronizes selected, signed records; it is not a shared live database.

## 7. Agent roles

- Supervisor: decomposes a request, assigns bounded tasks, and tracks completion.
- Market: describes validated market facts; no execution authority.
- Strategy: generates hypotheses and test plans.
- Bull / Bear: independently argue for and against a hypothesis.
- Critic: checks logic, evidence coverage, contradictions, and unsupported claims.
- Risk: applies deterministic risk rules and reports constraints.
- Research: retrieves and summarizes approved sources.
- Memory: retrieves relevant records and proposes durable memories; writes require validation.

BULL and BEAR run independently. CRITIC evaluates both against the same evidence snapshot. A consensus score is informational and cannot override deterministic validators or human approval.

## 8. Model routing and resource profiles

The model router selects a provider based on device capability, task class, context size, latency budget, and privacy policy. Provider adapters must implement one common interface and report model ID, quantization, context limit, and availability.

- PC profile: CPU-first; optional local quantized models; bounded concurrency (start at one generation at a time).
- Android profile: small quantized models only when supported; otherwise deterministic tools and cached knowledge remain available offline.
- Remote inference is optional, disabled by default, and must never be required for core task management.

The compact in-house Transformer is an experimental research component, not a substitute for a capable pretrained language model. Keep it separate from the production agent provider interface until it demonstrates useful quality on evaluation sets.

## 9. Security

- Bind local services to loopback by default.
- Authenticate the PC↔Android bridge with device pairing, short-lived tokens, and mutual identity verification.
- Encrypt transport; sign synchronized records; reject replayed sequence numbers.
- Store secrets in OS-backed secure storage where available; never commit secrets.
- Use capability-based tools, per-task workspaces, path allow-lists, timeouts, output limits, and process isolation.
- Treat prompts, retrieved documents, GitHub issues, market text, and model output as untrusted data.
- Log security-relevant events without logging credentials or private keys.

## 10. Implementation sequence

1. Define typed contracts, policy evaluator, and SQLite migrations.
2. Implement task engine and transactional outbox with restart-recovery tests.
3. Add worker session interface and deterministic mock workers.
4. Add model-provider interface and local inference adapter.
5. Add Bull/Bear parallel analysis and Critic evidence validation.
6. Add retrieval/memory with provenance and deletion/retention controls.
7. Implement Android runtime and authenticated sync protocol.
8. Add end-to-end, resource, fault-injection, and security tests.

## 11. Acceptance criteria

- A task survives process termination and resumes without duplicate side effects.
- Every worker report is schema-validated and tied to evidence or explicitly marked unsupported.
- No model output can bypass Policy or deterministic risk validation.
- PC and Android can each operate offline with independent state.
- Bridge loss does not corrupt either device's task store.
- DEMO/PAPER boundaries are enforced by code and tests, not prompts.
- `pnpm check` and the relevant Python tests pass before a change is considered complete.
