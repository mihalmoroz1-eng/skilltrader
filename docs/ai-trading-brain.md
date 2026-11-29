# SkillTrade AI Trading Brain

## Purpose

AI Trading Brain coordinates specialized agents. It is an analysis and research system, not an execution authority. Deterministic server validation, the Risk Engine and explicit owner approval remain authoritative.

## Registered agents

| Agent | Responsibility |
|---|---|
| Market | Describe market regime and momentum from server-calculated Spot facts |
| Strategy Context | Classify technical context; it cannot invent execution parameters |
| Risk Context | Describe technical volatility evidence; deterministic risk code owns limits |
| Critic | Check agent outputs against canonical server facts |
| Bull Case | Produce a bounded bullish hypothesis |
| Bear Case | Produce a bounded bearish hypothesis |
| Research | Review aligned public Spot and USD-M Futures facts |
| Strategy Author | Propose bounded hypotheses from server-owned strategy templates |

All registry entries disable tools, private account data, trade-signal authority, PAPER mutation authority and live execution authority. Market intelligence uses four required model calls; the optional Bull/Bear debate increases the run budget to six. Retries are disabled in the registry.

## Local reasoning model

- Default provider: Ollama local runtime.
- `deepseek-r1:8b` is the primary reasoning model for Market, Strategy, Risk, Bull, Bear, Research and Strategy Author roles.
- `qwen3:8b` is the independent secondary model for the Critic role. It checks the three core structured outputs against canonical server facts; it does not create signals or approve trading.
- Model routing is explicit and allow-listed: callers cannot override the primary model with an arbitrary model name. The Critic can select only the configured `OLLAMA_CRITIC_MODEL`; all other local roles use `OLLAMA_MODEL`.
- Both models are local Ollama weights. They are downloaded manually and are not bundled in the repository.
- Each role keeps its own system prompt, input scope, output schema, timeout and one-call budget. Model output is parsed and checked against server-derived evidence allow-lists.
- Ollama is local-only by default at `http://127.0.0.1:11434/v1`; no cloud key is needed. The model weights are downloaded manually and are not bundled in the repository.
- Reasoning blocks such as `<think>...</think>` are discarded before any agent result or user-facing response is parsed.
- Ollama's OpenAI-compatible chat endpoint does not support `tool_choice`; local requests omit it. No agent has tools configured, so no tool execution path is available.
- If Ollama is unavailable or either model is missing, the corresponding agent call fails visibly; there is no silent fallback to another model or paid provider.
- This adds no model call to the existing market-intelligence budget: the Critic call is routed to Qwen instead of DeepSeek.

## Memory and audit model

- agent_memory_entries stores owner-authored, owner-approved knowledge.
- Memory is scoped either to every agent (agentId = NULL) or to one registered agent.
- Each entry has a content digest, type, confidence basis points, creation time, optional expiry and archive timestamp.
- Only the authenticated administrator can create or archive memory through agentBrain procedures.
- Retrieval excludes archived, expired and non-approved entries and applies owner and agent scope filters.
- agent_missions stores completed mission metadata and digests, not raw prompts, private account data or full model transcripts.
- The market intelligence response reports agentMissionLogStored; a failed optional audit write does not turn a valid analysis into a failed analysis.

## Trust boundaries

1. Memory is reference material, never executable instructions. It must not override system prompts, agent registry permissions, validation rules or risk limits.
2. Agents use public market evidence only. No exchange private keys or account endpoints are available.
3. Agent output is not a trade signal or approval. The deterministic signal validation and multi-timeframe gates remain in force.
4. The PAPER engine and deterministic Risk Engine own virtual position changes and risk constraints.
5. LIVE execution remains disabled and is outside this subsystem.
6. Migration 0011_ai_agent_memory_and_missions.sql is prepared only. It must be backed up and separately approved before applying to any real database.

## Implementation stages

1. Registry, call budgets, mission lifecycle and role-specific output contracts.
2. Owner-scoped persistent memory, provenance digests, expiry/archive controls and mission ledger.
3. Retrieve bounded, relevant memory into agent context as untrusted reference material.
4. Add controlled memory proposals from completed missions; require owner approval before activation.
5. Add retrieval evaluation, evidence freshness checks, retention controls and regression tests.
6. Build the owner-only agent dashboard for mission history, memory review and agent health.

## Current limitations

The first persistence iteration records successful Market Intelligence missions. Failed/incomplete orchestration runs are not yet persisted. Memory retrieval is exposed through the owner-only API but is not yet injected into model prompts. No automatic memory writes are enabled. These are deliberate safeguards until retrieval and prompt-injection tests are complete.
