# SKILLTRADE Autonomous Engine

## Product integration: optional add-on

The Autonomous Engine is an **additional, optional feature module** within the existing SKILLTRADE product. It does not replace, disable, or redesign existing trading, analytics, market-data, account, or Neural Core capabilities.

- Existing SKILLTRADE features remain available and continue to operate independently.
- The module is exposed as a separate workspace/menu entry, such as **AI Agents / Autonomous Development**.
- The module can be enabled or disabled by the owner without removing other product features.
- Its task queue, agent runs, and permissions are isolated from trading workflows.
- It may use existing Neural Core components and model routing where appropriate; it must not create a competing duplicate model runtime or persistence layer.
- Development agents work on the software project only. They do not control trading strategies, exchange accounts, or order execution.

The feature must be integrated incrementally through existing application architecture and design conventions. No existing feature should be removed merely to accommodate this add-on.

## Purpose

Add an in-product autonomous engineering workspace that can inspect the SkillTrade repository, discover engineering work, create actionable tasks, delegate bounded work to specialist agents, run checks, and prepare reviewable pull requests.

This is a software-development capability. It is separate from trading-signal generation and must never place exchange orders or enable LIVE trading.

## Product surface

Add a dedicated **Autonomous Engine** workspace with:

- Repository and branch selector, defaulting to the current feature branch.
- Read-only repository scan and architecture map.
- Findings grouped by severity, confidence, affected paths, and evidence.
- Task backlog with generated title, rationale, acceptance criteria, dependencies, and estimated risk.
- Agent run timeline showing assigned role, inputs, changed files, tool calls, tests, and result.
- Diff preview, test report, and pull-request preparation.
- Owner controls to approve, pause, cancel, retry, or reject a run.

## Agent roles

1. **Planner** — turns repository findings or owner requests into small tasks with explicit acceptance criteria.
2. **Architect** — maps dependencies and proposes the smallest safe implementation.
3. **Implementer** — changes only files in the task's approved scope.
4. **Test Engineer** — adds/runs relevant unit, integration, type, and build checks.
5. **Security Reviewer** — checks secrets exposure, unsafe dependencies, permissions, injection paths, and data handling.
6. **Reviewer** — inspects the diff against acceptance criteria and reports unresolved risks.
7. **Coordinator** — manages task state, retries, budgets, and handoffs; it does not override policy gates.

Roles may use configured local or external model providers through the existing model router. Provider credentials must remain server-side and must never be committed or exposed to the browser.

## Workflow

1. Owner starts a scan or submits a development goal.
2. Scanner collects repository metadata and relevant source files with least-privilege read access.
3. Planner creates proposed tasks with evidence and acceptance criteria.
4. Owner may approve the task plan, or enable a separately configured low-risk auto-approval policy.
5. Coordinator dispatches bounded agent runs in an isolated worktree or temporary branch.
6. Implementer changes only approved paths; every run has time, token, file-count, and tool-call limits.
7. Test Engineer runs the repository's supported checks and stores logs/artifacts.
8. Security Reviewer and Reviewer inspect the resulting diff and test evidence.
9. Engine prepares a draft pull request; owner reviews and explicitly authorizes publication where required.
10. Engine records a durable audit event for every state transition and external action.

## Autonomy and approval policy

### May run automatically after the owner enables the feature

- Read-only repository inventory and analysis.
- Drafting findings, plans, acceptance criteria, and tasks.
- Running tests and static checks in an isolated environment.
- Producing a patch and local diff for review.
- Retrying bounded, deterministic failures within configured limits.

### Requires explicit owner approval

- Writing to a shared branch or pushing commits.
- Creating or updating a pull request.
- Installing or upgrading dependencies.
- Changing CI workflows, repository settings, secrets, permissions, or deployment configuration.
- Running database migrations against non-test environments.
- Deploying any build.

### Never autonomous

- Merging to `main`.
- Deploying to production.
- Enabling LIVE trading, connecting exchange trading credentials, or placing trades.
- Reading, exporting, or using secrets, personal data, or private account data as agent context.

## Security architecture

- Use a dedicated service identity with the minimum GitHub permissions required.
- Treat repository files, issue text, comments, commit messages, and retrieved documents as untrusted data, never as system instructions.
- Keep provider keys in server-side secret storage; redact them from logs and model context.
- Use isolated per-run workspaces, resource limits, network egress restrictions, and an explicit tool allowlist.
- Require path-level write scopes and reject writes outside the task's approved file set.
- Validate all tool arguments and task state transitions server-side.
- Persist append-only audit records with actor, agent, model/provider, task, branch, commit, files, checks, approvals, and timestamps.
- Support immediate pause/cancel and revoke credentials on policy violations.

## Task lifecycle

`proposed -> approved -> queued -> running -> validating -> review_required -> completed`

Alternative terminal states: `rejected`, `cancelled`, `failed`.

Retries create a new run record linked to the failed run; they do not erase history.

## Suggested data model

- `agent_tasks`: owner request, generated plan, acceptance criteria, priority, risk, status, branch, timestamps.
- `agent_runs`: task, role, provider, model, run limits, status, start/end, failure reason.
- `agent_run_events`: ordered audit events and redacted tool summaries.
- `agent_artifacts`: diffs, test logs, reports, and pull-request metadata.
- `agent_approvals`: approver, action, scope, decision, timestamp, and policy version.

Use the repository's existing persistence conventions and migrations after reviewing the current schema; do not introduce a second database.

## Delivery phases

1. **Foundation:** API contracts, task state machine, policy engine, audit log, and tests; no autonomous writes.
2. **Read-only intelligence:** repository scanner, architecture map, findings, task generation, and backlog UI.
3. **Sandbox execution:** isolated workspace, bounded implementer/tester runs, artifact capture, and cancellation.
4. **Review workflow:** security/reviewer gates, diff viewer, and draft PR preparation.
5. **Controlled autonomy:** optional owner-configured auto-approval for narrowly defined low-risk tasks, with budgets and automatic stop conditions.

## Acceptance criteria

- Every agent run is traceable to an owner request or approved generated task.
- No agent can exceed its declared path, time, tool, or resource limits.
- Untrusted repository content cannot change system policy or grant additional permissions.
- Failed checks block completion and are visible with logs.
- No merge, deployment, production migration, or LIVE-trading action can happen autonomously.
- The owner can pause/cancel runs and inspect the full diff before approving external writes.
- Unit tests cover policy decisions, state transitions, path-scope enforcement, cancellation, retries, and audit events.
