# SkillTrade PC–Android Standalone Architecture and Hybrid Bridge

**Status:** Approved architecture decision  
**Scope:** SkillTrade PC and SkillTrade Android  
**Branch:** `feature/market-data-intelligence`  
**Trading safety:** DEMO/PAPER only. LIVE trading remains disabled.

## 1. Product decision

SkillTrade consists of two independently usable applications:

- **SkillTrade PC** is a full desktop application with its own UI, storage, agent orchestration, local model runtime, research and backtesting capabilities.
- **SkillTrade Android** is a full mobile application with its own UI, storage, agent orchestration, local model runtime and mobile-appropriate analysis capabilities.

Neither application requires the other to start, authenticate locally, perform its supported work, or retain its data. The bridge is an optional synchronization and remote-assistance feature. Loss of the bridge must never disable local functionality.

This is a product architecture decision, not a claim that all runtimes or bridge features are already implemented.

## 2. Hybrid bridge

The bridge uses a **hybrid connection strategy**:

1. Prefer a direct authenticated connection over the local network when both devices can reach each other.
2. Support a secure direct internet connection when network conditions and NAT traversal permit it.
3. Fall back to an explicitly configured relay when a direct route is unavailable.
4. If no route is available, queue eligible sync messages locally and retry when connectivity returns.

The relay is transport infrastructure only. It must not become the authoritative data store, agent coordinator, model host, or mandatory application backend. Avoid requiring a paid relay service; direct LAN operation must remain available without one.

### Transport

- HTTPS for pairing, device registration, capability exchange and bounded synchronization requests.
- WebSocket over TLS for live bridge events and remote-control status.
- A versioned message envelope for all bridge messages.
- No public unauthenticated Ollama, llama.cpp, model-runtime or agent-control endpoints.

### Pairing and trust

- Pair devices through an owner-confirmed one-time code or QR-based flow.
- Authenticate each device independently; revoke a device without resetting the other application.
- Use TLS in transit and protect stored credentials with platform-appropriate secure storage.
- Apply least privilege: pairing does not automatically grant permission to execute arbitrary commands.
- Require explicit owner authorization for remote actions that change settings, start expensive jobs, or control another device's compute/voice session.
- Reject expired, malformed, replayed, oversized, or unsupported-version messages.
- Do not transmit model files, private keys, exchange credentials, or unrestricted filesystem commands through the bridge.

## 3. Offline-first behavior

Each application owns its own local database and remains usable offline.

When disconnected:
- local agent tasks continue within the device's resource budget;
- local PAPER portfolio, settings, research cache and decision history remain accessible;
- outgoing sync events are stored in a bounded durable queue;
- the UI clearly shows local-only, syncing, connected, or disconnected status;
- queue limits and retention prevent unbounded disk growth.

When reconnected:
- exchange versioned events using stable IDs and idempotency keys;
- acknowledge only after durable receipt;
- retry transient failures with bounded exponential backoff and jitter;
- detect duplicate delivery and apply each event at most once logically;
- surface conflicts rather than silently overwriting owner decisions or newer local state.

Each device remains authoritative for its device-local settings and runtime state. Shared records use explicit ownership, revision numbers, timestamps and conflict policies. Never use last-write-wins for approvals, risk limits, or safety controls.

## 4. Responsibilities by platform

### PC

- TypeScript/Node.js owns agent orchestration, policy enforcement and PC APIs.
- Ollama hosts local PC models.
- DeepSeek-R1:8b is the primary reasoning model; Qwen3:8b is the independent critic.
- On a mid-range 16 GB PC, schedule inference sequentially and avoid keeping both 8B models resident simultaneously.
- Heavy research, long-context analysis and backtesting are PC-optimized capabilities.

### Android

- Kotlin owns application lifecycle, permissions, UI, persistence integration, model selection, battery/thermal UX and cancellation.
- C++20 via Android NDK/JNI hosts the local llama.cpp runtime.
- Compact quantized GGUF models are the default mobile target; 7B/8B models are experimental opt-in only, not a baseline requirement.
- The phone runs its own eight agent roles using bounded tasks and shared local models; it must not attempt to keep eight model instances resident.
- Android must continue to function when the PC is powered off.

### Agent roles

Both applications expose the same eight logical roles:

1. Market
2. Strategy Context
3. Risk Context
4. Critic
5. Bull Case
6. Bear Case
7. Research
8. Strategy Author

These are roles, not eight permanently running neural networks. A coordinator schedules role tasks and serializes shared voice output; it is not a ninth specialist agent. Deterministic risk controls remain authoritative over AI-generated opinions.

## 5. Resource-aware execution

Model routing must use measured device capabilities rather than assuming a fixed device class.

- Permit one local inference generation at a time by default.
- Use conservative context and completion limits on mobile.
- Pause or defer work under low memory, critical thermal state, battery saver or explicit owner pause.
- Unload models between roles when required by memory pressure.
- Expose model unavailable / insufficient resources states honestly; do not silently fall back to paid hosted inference.
- Download model weights only after owner action. Keep weights out of Git. Verify model revision, quantization, tokenizer compatibility, license and SHA-256 before loading.

The initial PC and Android resource profiles are starting policies and must be benchmarked on representative hardware before being treated as performance guarantees.

## 6. Bridge message envelope

Every message should carry a schema equivalent to:

```ts
type BridgeEnvelope<T> = {
  schemaVersion: number;
  messageId: string;
  idempotencyKey: string;
  sourceDeviceId: string;
  targetDeviceId?: string;
  createdAt: string;
  expiresAt?: string;
  kind: string;
  payload: T;
};
```

Validate the envelope and the payload against an allowlisted message kind before dispatch. Include correlation IDs for request/response workflows. Keep payloads bounded and avoid forwarding raw model prompts or private local data unless the owner explicitly enables that data category.

Initial message categories:
- device presence and capability summaries;
- sync cursor and durable acknowledgements;
- approved research/result summaries;
- task requests and task status;
- owner-authorized pause/resume/cancel commands;
- voice session state and bounded transcript/utterance events.

Never accept remote instructions that bypass local owner controls, risk gates, or application permissions.

## 7. Data synchronization policy

Synchronize only explicitly selected categories. Provide per-category controls for research summaries, task history, PAPER portfolio snapshots, preferences and voice transcripts.

Do not synchronize by default:
- model weights;
- device secrets or credentials;
- exchange API keys;
- raw private files;
- unapproved AI-generated trading actions.

Use append-only audit records for approvals, rejected commands, risk decisions and bridge security events. Preserve source device, actor, timestamp and correlation ID.

## 8. Trading and safety boundaries

- DEMO/PAPER remains the only enabled trading mode.
- No bridge message can enable LIVE trading.
- AI agents may analyze, critique and propose hypotheses; they do not directly place orders.
- Deterministic risk gates and duplicate-execution protection remain mandatory.
- Any future execution capability requires a separate explicit owner-approved design and review.
- No merge to the default branch, deployment, or LIVE activation is authorized by this architecture decision.

## 9. Implementation sequence

1. Define shared TypeScript bridge schemas, versioning, validation and contract tests.
2. Implement device identity, pairing, revocation and local authorization.
3. Implement direct LAN transport and offline durable queues.
4. Add TLS WebSocket events and HTTPS sync endpoints.
5. Add optional relay fallback behind the same transport interface.
6. Integrate Android Kotlin bridge client and PC bridge service independently.
7. Add reconnection, duplicate delivery, conflict, expiry and revocation tests.
8. Run security review and performance tests on a mid-range Windows PC and Android phone.

## 10. Acceptance criteria

- PC starts and completes supported local tasks with Android absent.
- Android starts and completes supported local tasks with PC absent and internet unavailable.
- Disabling the bridge does not disable either app.
- Direct LAN pairing and synchronization work without a relay.
- Relay fallback works only when configured and authenticated.
- Reconnection does not duplicate logical events or overwrite owner approvals.
- Revoked devices cannot reconnect or issue commands.
- Invalid, expired, replayed and unsupported-version messages are rejected.
- Low-memory and thermal-pressure states pause or degrade work safely.
- No LIVE order path is introduced by bridge functionality.

## 11. Current implementation status

This document records the approved target architecture. It does not imply that pairing, direct transport, relay fallback, durable cross-device synchronization, or the Android llama.cpp runtime are already complete. Each implementation stage must be delivered with tests and verified on target hardware.
