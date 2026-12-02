# AI collective decisions and owner approval

## Confirmed operating mode

- Agents may independently analyze, debate, compare scenarios, and propose a decision.
- A proposal is not an instruction to execute.
- Only the authenticated owner can approve or reject a proposal.
- All execution remains PAPER/DEMO. LIVE is disabled and is not an available action type.
- The deterministic Signal Validation and Risk Engine remain authoritative; agent consensus cannot override them.

## Decision lifecycle

`drafted by agents -> consensus validated -> pending owner approval -> approved/rejected/expired -> execution claim -> executed/failed`

The owner approval is bound to an immutable SHA-256 decision digest, owner identity, proposal ID, and expiry. The owner API accepts the expected digest so stale or altered proposals cannot be approved. Owner-scoped idempotency keys prevent duplicate proposals. Conditional status updates allow only one transition from pending to approved/rejected and only one claim from approved to executing.

## Persistence

Migration `0012_agent_decision_approval.sql` creates:
- `agent_decision_proposals`: immutable proposal content, consensus, status, expiry, digest and idempotency key.
- `agent_decision_audit`: append-only proposal, approval/rejection and execution-claim events.

The migration is prepared only. It has not been applied to any database.

## API

- `agentDecisions.propose`: owner-only; stores an agent-approved proposal.
- `agentDecisions.list`: owner-only; lists proposals.
- `agentDecisions.decide`: owner-only; approves or rejects a pending, unexpired proposal using its exact digest.

## Important integration boundary

The persistence and owner-approval API are implemented, but the autonomous orchestration graph is not yet wired to automatically produce these proposals from the eight live agent outputs. The PAPER execution claim is a guarded state transition, not a trade executor. Do not call it as if a PAPER position has been opened. The next integration step must connect validated consensus and approved proposals to the existing PAPER execution service, revalidate the market snapshot and Risk Engine immediately before execution, then atomically record the result. Any material change to price, size, strategy or risk invalidates approval and requires a new proposal.

No private exchange credentials, exchange order endpoints, withdrawals or LIVE execution are permitted.
