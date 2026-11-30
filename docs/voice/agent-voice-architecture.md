# SkillTrade Multi-Agent Voice Communication

**Approved configuration:** full multi-agent sessions, individual agent voice profiles, owner voice control enabled.
**Target branch:** `feature/market-data-intelligence`.
**Execution policy:** PAPER/DEMO only. No LIVE trading, exchange order access, deployment or PR merge.

## Product identity boundary

SkillTrade is a standalone product with its own name, agent roster, visual identity and architecture. Do not reuse names, logos, mascots, brand assets, project references, code or product-specific assumptions from unrelated projects. Shared open-source libraries and generic engineering patterns may be evaluated independently, but product identity and implementation remain SkillTrade-owned.

## Canonical SkillTrade agent roster

The eight registered agents are exactly: Market (`market`), Strategy (`strategy`), Risk (`risk`), Critic (`critic`), Bull (`bull`), Bear (`bear`), Research (`research`) and Strategy Author (`strategy_author`). These IDs in `shared/agentRegistry.ts` are authoritative. Do not replace them with invented umbrella roles or rename them without owner approval. Each role has its own mascot, color and voice profile; role specialization does not require a separate continuously running model. The SkillTrade Coordinator is the orchestration component that schedules these eight agents, applies owner controls and serializes voice turns; it is not a ninth specialist agent and does not need a separate mascot or model.

## Pixel agent companions

The web agent room uses eight original 8×8 pixel-art mascots inspired by retro virtual pets, with a warm orange, coral and peach visual direction reminiscent of the visual mood associated with Claude. This is an aesthetic reference only: do not reproduce the Claude logo, wordmark, exact iconography, or proprietary character artwork. Each registered agent has a distinct silhouette, accent palette and sprite so roles remain recognizable at small sizes. Supported visual states are idle, thinking, speaking, listening, reviewing, warning and offline; animations must respect reduced-motion preferences and include accessible text labels. The roster currently uses placeholder/idle state until live session events are wired to the UI.

### Per-agent color identity

Each agent has its own persistent primary color, used consistently by its mascot sprite, nameplate, voice activity ring, globe marker and transcript badge. Do not recolor the entire roster with one shared orange tint.

The palette is implemented as shared typed tokens in `shared/agentVisuals.ts`; both mascot rendering and globe nodes consume the same source of truth. The selected roster item and focus panel also use the selected agent's identity color. A Vitest suite checks complete role coverage, uniqueness and valid hex values.

| Agent | Primary identity color |
|---|---|
| Market | Electric cyan |
| Strategy | Violet |
| Risk | Emerald green |
| Critic | Magenta |
| Bull | Lime green |
| Bear | Coral red |
| Research | Warm amber |
| Strategy Author | Ice blue |

Colors are identity tokens, not status indicators. Status must also use an icon/label so meaning is never conveyed by color alone.

## Runtime design

All agent speech is coordinated by one session manager. Agents do not open peer-to-peer audio channels and cannot address each other outside the coordinator. In FULL mode, every registered agent may submit a bounded text utterance to the shared queue. The coordinator serializes playback, tags each utterance with its agent identity and voice profile, and records the session event stream.

Owner controls:
- pause: stop starting new utterances while retaining queued messages;
- resume: continue the queue;
- interrupt: invalidate active playback and clear pending utterances;
- stop: permanently stop the session and clear all pending work.

Only the authenticated session owner may read, enqueue, or control a session. The audio output layer must stop playback when the interruption version changes.

## Free local speech stack

- **Piper**: local text-to-speech runtime; select a model whose individual voice/model licence permits the intended use.
- **whisper.cpp**: local speech-to-text runtime, C/C++ implementation; choose a compatible multilingual model and verify its model licence separately.
- **WebSocket**: transport for session events and audio chunks; authenticate every connection and bind it to the owner session.
- **Kotlin / Android**: microphone permission, push-to-talk, playback, and owner controls.
- **C++20 / Android NDK**: optional native audio framing, resampling and codec work where profiling justifies it.
- **TypeScript / Node.js**: orchestration, validation, queue, event protocol and adapters.

No cloud speech API, paid SDK, account key or bank card is required by the target design. Local binaries and model files are separate runtime prerequisites; their presence is not implied by this repository code.

## Security and reliability

- No audio bytes, transcripts, or voice biometrics are stored by the initial session manager.
- Validate MIME type, duration, byte size and sample rate at the audio ingress boundary.
- Do not accept arbitrary remote audio URLs. Use authenticated upload streams or bounded binary frames to prevent SSRF.
- Do not expose audio providers or operating-system commands to model agents.
- Agent messages are text payloads validated against the registered agent ID and bounded length.
- A voice is a presentation identity only; it grants no additional agent permissions.
- Owner interruption invalidates in-flight playback by incrementing a monotonic interruption version.
- The initial manager is process-local and ephemeral. Multi-instance deployments require a shared durable event/queue store before production use.

## Current implementation status

Implemented in this branch:
- shared Zod schemas and event/session contracts;
- eight original pixel mascots integrated into the existing 3D agent globe and roster;
- default distinct voice profile IDs for every registered agent;
- bounded process-local session manager;
- owner-only access, serialized queue, pause/resume/interrupt/stop;
- unit tests for access control, queue ordering, interruption and capacity.

Not yet implemented:
- authenticated tRPC endpoints and WebSocket transport;
- wiring real voice-session events to mascot status and speaking animations;
- Piper and whisper.cpp process adapters and installation/model setup;
- Android microphone/playback UI and owner controls;
- actual streaming audio, echo cancellation, VAD and audio codec pipeline;
- persistent session history and multi-instance coordination;
- end-to-end tests on Android hardware.

The existing `server/_core/voiceTranscription.ts` depends on a configured hosted speech service and is not the free local speech path. It must not be treated as evidence that local speech recognition is already operational.
