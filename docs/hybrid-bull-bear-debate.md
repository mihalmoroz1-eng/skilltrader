# Hybrid Bull/Bear Debate — SkillTrade

Status: owner-approved architecture, implementation target for the current working branch.

## Decision

SkillTrade uses a hybrid debate pipeline:

1. Parallel first-pass analysis.
2. A reciprocal rebuttal round between Bull and Bear.
3. Independent Critic review of the original evidence and the complete debate record.
4. Deterministic Risk Engine and signal-eligibility gates remain authoritative.

This is an analytical workflow only. It does not generate an exchange order, approve a PAPER position, change risk limits, or enable LIVE execution.

## Execution graph

All model calls use the same immutable, server-derived market snapshot and evidence digest.

| Stage | Agents | Scheduling | Calls |
|---|---|---:|---:|
| Initial analysis | Market, Strategy, Risk, Bull, Bear | Parallel | 5 |
| Rebuttal | Bull responds to Bear's initial case; Bear responds to Bull's initial case | Parallel after stage 1 | 2 |
| Independent audit | Critic reviews Market, Strategy, Risk, both initial cases, both rebuttals, and server evidence | Last | 1 |
| **Maximum** | **Six roles, eight invocations** | **Bounded** | **8** |

The existing eight agent identities remain unchanged. Bull and Bear each have two bounded invocations in a debate run; they are not new agents. The non-debate path remains the existing four-call path.

## Rebuttal contract

Each rebuttal must:
- receive the opposing initial case, its own initial case, and the same canonical server facts;
- identify which opposing evidence is supported by the server snapshot;
- identify which claims are unsupported, contradicted, or not addressable from the supplied data;
- preserve its original direction (Bull remains bullish; Bear remains bearish);
- use only its own role's evidence allow-list;
- return strict structured JSON with no free-form chain-of-thought;
- never create price targets, entries, exits, leverage, position sizes, or trade instructions.

A rebuttal may concede a point. It must not manufacture a counter-argument when the evidence is insufficient.

## Critic contract

Critic is invoked only after both rebuttals have completed. It receives:
- canonical server facts and evidence digest;
- Market, Strategy and Risk structured outputs;
- Bull and Bear first-pass outputs;
- Bull and Bear rebuttal outputs;
- provenance and data-quality metadata.

Critic checks unsupported claims, contradictions, ignored counter-evidence, overconfidence, and whether either side misrepresented the opposing case. Critic must return `consistent`, `contradictory`, or `insufficient_evidence` plus bounded conflict codes.

Critic must not choose a winning side or convert the debate into a LONG/SHORT signal. A contradictory or insufficient Critic result makes the whole analysis inconclusive.

## Resource limits

- Debate mode: maximum eight model calls total.
- No retries; no automatic model downloads.
- Per-call timeout remains bounded by the agent registry.
- Bull and Bear each have a maximum of two calls per debate run.
- The owner must explicitly enable debate mode; normal refreshes do not silently trigger the additional calls.
- Model calls are scheduled by the device profile: Ollama on PC, llama.cpp on Android. Android uses its smaller local models and a lower concurrency limit to avoid memory pressure.
- Initial Bull/Bear calls may run concurrently. Rebuttal calls may run concurrently only after both initial outputs have passed schema and evidence validation. Critic runs last.
- If any required debate stage fails, times out, or returns invalid evidence, the result is inconclusive; do not silently downgrade it to a bullish or bearish conclusion.

## Mission and audit record

Each invocation is a distinct mission event with:
- stable role ID (`bull` or `bear`);
- stage (`initial` or `rebuttal`);
- run ID and parent mission reference;
- model/runtime identifier and prompt version;
- input/output SHA-256 digests;
- start/end timestamps, status, and safe failure code.

The UI may show one character per agent, but must show both stage events in that character's mission history. Do not invent additional agent identities for the rebuttal round.

## Acceptance tests

1. Debate disabled: preserve the existing four-call path and result shape.
2. Debate enabled: exactly eight calls in the successful path.
3. Initial Market/Strategy/Risk/Bull/Bear calls start before any rebuttal call.
4. Neither rebuttal starts until both initial Bull and Bear outputs validate.
5. Bull rebuttal receives Bear initial output; Bear rebuttal receives Bull initial output.
6. Critic starts only after both rebuttals validate and receives the complete debate record.
7. Unsupported or directionally invalid evidence is rejected at every stage.
8. Any failed initial/rebuttal/Critic call produces an inconclusive result and no signal.
9. Critic contradiction or insufficient evidence produces an inconclusive result.
10. No AI output can mutate PAPER state, bypass Risk Engine, change limits, access private exchange data, or invoke LIVE execution.
11. The call budget is enforced at runtime and in the registry.
12. Android scheduling is bounded and does not load both large models simultaneously.

## Safety boundary

Public exchange data is read-only. No exchange trading keys, private account endpoints, real orders, withdrawals, LIVE mode, production deployment, or automatic merge are permitted. All output remains advisory research; PAPER actions continue to require the existing explicit owner workflow and deterministic risk checks.
