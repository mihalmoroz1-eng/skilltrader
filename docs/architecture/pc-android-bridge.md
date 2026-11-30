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


## 12. Security objective and threat model

Protect both endpoints independently and protect the bridge as an untrusted network boundary. The design must reduce the likelihood and impact of:
- unauthorized access to either device or its local data;
- theft or replay of pairing tokens and session credentials;
- man-in-the-middle attacks and rogue relay servers;
- malicious LAN peers, hostile Wi-Fi and internet scanning;
- compromised or revoked devices attempting to reconnect;
- malicious files, model artifacts, plugins, dependencies or update packages;
- prompt injection in market feeds, documents, web pages and research sources;
- an AI agent attempting to exceed its role or invoke an unauthorized tool;
- denial of service through oversized messages, repeated pairing attempts or resource exhaustion;
- local malware or a fully compromised operating system.

**Security limitation:** no application can guarantee that a device is impossible to hack, especially if its operating system or owner account is already compromised. The objective is defense in depth, minimal exposed attack surface, rapid revocation, safe failure and auditable recovery.

## 13. Endpoint hardening

### Windows PC

- Bind local control and model-runtime services to loopback by default. Never expose Ollama or internal agent APIs directly to the public internet.
- Use Windows Defender Firewall with inbound deny-by-default rules; open only the bridge listener when the owner enables pairing or connectivity.
- Do not require administrator privileges for normal application operation. Separate any privileged installer/update operation from the runtime.
- Store device credentials and encryption keys using Windows-protected credential/key storage (for example DPAPI/Credential Manager); never store plaintext secrets in config files, logs or the repository.
- Validate executable and update-package signatures before installation. Reject unsigned or tampered update packages.
- Keep Windows, drivers and runtime dependencies patched. Provide a clear security status when the OS or application is out of date.

### Android

- Keep private data in app-internal storage; do not place tokens, databases or transcripts in shared storage.
- Use Android Keystore for non-exportable device keys where supported; require device authentication for sensitive owner actions where practical.
- Apply Android network security configuration: HTTPS/TLS only for remote traffic, cleartext disabled by default, and no permissive trust-all certificate callbacks.
- Request only required permissions. Microphone access is explicit and visible; do not record or stream audio while voice is stopped.
- Use Android sandboxing and app-private files. Do not expose exported components, content providers or debug endpoints unnecessarily.
- Release builds must disable debuggable mode and must not contain test credentials, signing secrets or verbose sensitive logs.
- Treat rooted devices and compromised OS states as elevated risk; show a warning and disable high-impact remote-control actions if device integrity cannot be trusted.

## 14. Identity, authentication and bridge authorization

- Each installation creates a unique device identity and key pair. Never share one static secret between all installations.
- Pairing codes are short-lived, single-use, rate-limited and bound to the intended device pair. Display the device name and identity fingerprint on both screens; require owner confirmation on both endpoints.
- Use mutual device authentication for bridge sessions. Use TLS 1.3 where supported, with modern TLS configuration and certificate validation. Do not disable hostname verification.
- Prefer short-lived session credentials bound to device identity, with rotation and explicit revocation. Store refresh credentials only in platform secure storage.
- The relay must not be able to impersonate either endpoint. End-to-end authenticated message integrity must be verified by both clients even when traffic passes through a relay.
- Authorization is separate from authentication. Define a strict allowlist of command types and scopes. Read-only sync is the default.
- Remote pause/cancel can be granted a narrow scope. Starting compute, changing settings, pairing devices, exporting data or changing security controls requires a fresh owner confirmation on the receiving device.
- No remote command may change risk limits, enable LIVE trading, access arbitrary files, execute shell commands, install software, or extract secrets.
- Rate-limit pairing, authentication failures, sync requests and command dispatch. Apply lockout/backoff and security-event alerts without creating a remote denial-of-service primitive.

## 15. Application, agent and data security

- Treat all external market data, research documents, PDFs, web pages, imported files and model outputs as untrusted input.
- Defend against prompt injection by separating instructions from retrieved content, preserving provenance, limiting tool permissions and requiring deterministic policy checks before every tool call.
- Agents receive only the minimum tools and data needed for their role. The coordinator validates every requested action; agents cannot grant themselves permissions or call arbitrary operating-system commands.
- Use strict schemas and allowlisted message kinds. Reject unknown fields where appropriate, invalid types, oversized payloads, stale timestamps, expired messages and unsupported schema versions.
- Prevent path traversal, unsafe archive extraction, arbitrary URL fetches, SSRF, SQL injection, command injection and insecure deserialization.
- Use parameterized SQL queries, least-privilege database accounts and encrypted backups. Apply database migrations with explicit versioning and rollback strategy.
- Keep secrets out of logs, crash reports, telemetry, test fixtures and model prompts. Redact tokens, personal data and private transcript content.
- Model artifacts require owner-initiated download, license review, pinned revision, SHA-256 verification and safe storage. A checksum proves file integrity against a known expected digest; it does not prove that the model itself is benign.
- Pin dependencies and use lockfiles. Scan dependencies and build artifacts; review license and provenance. Do not auto-install unreviewed plugins or agent tools.
- Use a signed release manifest that identifies application version, platform, artifact digest and signing identity. Updates must fail closed if signature or digest validation fails.

## 16. Privacy, backups and incident response

- Provide an owner-visible list of paired devices, active sessions, granted scopes and recent security events.
- Allow immediate revocation of one device and rotation of credentials without disabling local offline operation on the other device.
- On revocation, invalidate sessions and queued remote commands for that device. Require fresh pairing to restore access.
- Encrypt sensitive local data at rest using platform-protected keys. Keep encryption keys separate from encrypted backups.
- Backups are opt-in, encrypted, versioned and restore-tested. Never include device credentials or private keys in portable backups.
- Provide export and deletion controls for synchronized data and voice transcripts.
- On suspected compromise: disconnect the bridge, revoke the affected device, rotate credentials, preserve local audit evidence, scan/reinstall from a trusted signed release, restore only verified data, and pair again.
- Security logs must be append-only where practical, timestamped, bounded in size and protected from ordinary agent modification. Avoid logging secrets or full sensitive payloads.

## 17. Security test and release gates

Before enabling bridge connectivity in a release, require automated tests for:
- pairing expiry, one-time use, brute-force throttling and device revocation;
- mutual authentication, invalid certificates, wrong hostnames and tampered messages;
- replay, duplicate delivery, stale timestamps, schema downgrade and oversized payloads;
- authorization denial for shell, filesystem, secret access, risk-limit changes and LIVE activation;
- relay compromise assumptions: relay cannot forge valid endpoint messages or read end-to-end encrypted payloads;
- offline queue tampering, expiry, quota exhaustion and safe recovery;
- database access control, path traversal, unsafe archive extraction and input validation;
- dependency and release-manifest integrity;
- Android exported-component and permission review;
- Windows firewall exposure and loopback-only service binding;
- prompt-injection attempts embedded in market data and retrieved documents.

Release criteria:
1. No unresolved critical or high-severity security findings.
2. Threat-model review and abuse-case review completed.
3. Tests pass on supported Windows and Android baselines.
4. Release artifacts are signed and independently verifiable.
5. Device revocation and recovery procedures are documented and tested.

Security tests must run in CI where practical. Penetration testing and independent review are required before exposing bridge connectivity beyond a trusted local network.


## 18. Zero-cost and open-source requirement

**Product requirement:** SkillTrade PC, SkillTrade Android, their local AI runtimes, security controls and direct PC–Android bridge must be usable without paid subscriptions, paid APIs, mandatory cloud hosting, paid SDKs or payment-card registration.

- Prefer permissively licensed open-source components (MIT, Apache-2.0, BSD) after checking the exact license of each component, model weights, tokenizer, voice and dataset separately.
- PC inference uses locally installed Ollama and owner-downloaded model artifacts. Android inference uses the approved local llama.cpp runtime and owner-downloaded compatible GGUF artifacts. No paid hosted inference fallback and no automatic transmission of prompts to third parties.
- Direct LAN bridge operation must work without any relay, hosted coordinator, domain purchase or cloud account.
- Internet direct connectivity and optional relay are enhancements only. A relay must never be required for local functionality or local synchronization on the same LAN.
- Do not introduce paid VPNs, message brokers, databases, monitoring, crash reporting, push-notification gateways, certificate services or build services as mandatory dependencies.
- Use platform-native free security facilities where available (Windows security/DPAPI, Android Keystore, OS firewall and TLS libraries). These are platform capabilities, not a promise that every operating-system or hardware configuration is cost-free.
- CI, dependency scanning, signing, distribution and update workflows must have a documented free/local path. Do not rely on a vendor's free tier as the only way to run the product.
- Any optional external service must be clearly labeled optional, explain its privacy and cost implications, and have a fully functional local alternative.
- Before adoption, record component name, exact version, source, license, model/data license where applicable, offline capability, and whether it can incur a charge.
- If a component requires payment, a subscription, a card, or a proprietary hosted endpoint for a required feature, reject it and select a free self-hostable alternative or implement the feature locally.
- Never claim that all costs are zero in every environment: the owner's PC, phone, electricity and internet access may have ordinary operating costs. The software must not impose mandatory recurring service fees.
