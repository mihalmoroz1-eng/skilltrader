# SkillTrade PC ↔ Android bridge security design

Status: design baseline; transport is not implemented.

## Current repository boundary

The repository contains a native Android application and a Node/TypeScript web/server application. It does not yet contain a dedicated Windows desktop runtime or desktop-local agent host. The Android protocol DTOs and canonical JSON encoder are in place, but no peer discovery, socket, WebSocket, TLS listener, pairing UI or bridge transport exists.

Do not disguise the web/server backend as the missing PC-local runtime: the PC and Android runtimes must remain independently usable.

## Security goals

- Pair only devices explicitly approved by the owner on both screens.
- Encrypt all bridge traffic in transit and authenticate the paired peer.
- Reject stale, duplicated, oversized, malformed and unsupported messages.
- Keep local AI inference on the device that owns the model.
- Transfer only allow-listed mission data and results; never transfer secrets or exchange credentials.
- No cloud relay, public port exposure, UPnP port mapping or automatic router configuration.
- Disconnecting the bridge must not stop either device's local agents.
- No remote shell, arbitrary code execution, filesystem browsing, package installation or trade execution command.

## Proposed pairing flow

1. The PC-local host generates a short-lived, cryptographically random, single-use pairing secret and a TLS 1.3 server certificate.
2. The PC displays a QR pairing payload containing the LAN endpoint, protocol version, certificate SHA-256 fingerprint, secret and expiry. The secret expires quickly and is rate-limited.
3. Android scans the QR, displays the PC identity and fingerprint, and requires explicit owner confirmation.
4. Android generates a non-exportable signing key in Android Keystore and sends its public key inside the certificate-pinned TLS session.
5. The PC consumes the pairing secret once, stores the Android public key in its local paired-device registry, and requires a fresh signed challenge for later sessions.
6. Both screens show the paired device name and provide immediate revoke/unpair controls.

The desktop implementation must use an OS-protected key store for its private identity key. Do not invent a custom cryptographic handshake: use platform TLS 1.3 and standard signature primitives, with a reviewed implementation and interoperability tests.

## Session and message controls

- Pin the desktop TLS certificate fingerprint obtained during QR pairing.
- Authenticate each reconnect with a nonce challenge signed by the Android Keystore key.
- Bind every message to the paired device identity, protocol version, message ID, correlation ID and bounded expiry.
- Add a monotonically increasing per-device sequence number and bounded duplicate-ID cache. Persist only pairing identity and replay-counter metadata; do not introduce a durable mission queue in this phase.
- Apply per-device rate limits, a 64 KiB maximum frame size, bounded in-memory buffering and strict JSON schema validation.
- Accept only `mission.dispatch`, `mission.result`, `mission.cancel` and `device.heartbeat` after role/owner authorization checks.
- Cancellation is owner-authorized; an agent message cannot cancel another mission.
- Reject unknown message types, unknown protocol versions, unknown fields, stale timestamps and invalid digests.
- Never put API keys, passwords, exchange keys, private account data or live-order instructions into bridge payloads.

## Implementation order

1. Finish canonical TypeScript/Kotlin serialization and add cross-platform golden JSON fixtures.
2. Select and build the dedicated Windows desktop-local host/runtime; keep it separate from the server deployment.
3. Implement QR pairing, certificate pinning, Android Keystore identity and desktop key storage.
4. Implement a small LAN-only TLS 1.3 transport with reconnect and bounded buffers.
5. Add replay protection, revocation, rate limits and permission-scoped message routing.
6. Test malformed frames, replay, expired pairing, revoked devices, network loss, clock skew and offline independence on physical devices.

## Explicit non-goals for this phase

No cloud relay, no persistent mission queue, no automatic background synchronization of all memory, no remote control of the other device, no deployment, no LIVE trading and no merge to `main`.
