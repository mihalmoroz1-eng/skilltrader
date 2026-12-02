# Local AI model runtime: mid-range PC and Android

**Status:** approved target architecture; implementation plan, not a claim that local inference is already integrated.
**Target branch:** `feature/market-data-intelligence`.
**Safety:** PAPER/DEMO only. No LIVE trading, deployment, PR merge, exchange order access, or paid inference APIs.

## Product requirement

SkillTrade must remain usable on a mid-range Windows/Linux PC and a mid-range Android phone. The eight agents are eight role/persona definitions, not eight concurrently resident LLM processes. One coordinator schedules bounded agent turns and reuses a small number of model runtimes.

## Supported baseline profiles

These are engineering targets for profiling, not hard minimum device requirements.

| Profile | Target device | Runtime policy |
|---|---|---|
| PC Balanced | 16 GB RAM, modern 6-core CPU, optional GPU | Ollama; one model resident at a time by default; sequential model switching for primary/critic |
| Android Balanced | 6–8 GB RAM, modern 6–8-core ARM64 SoC | llama.cpp Android NDK/JNI; compact GGUF model; one inference session at a time |
| Low-memory fallback | PC with 8 GB or Android with 4 GB | Disable local LLM by default or use a separately validated very small model; deterministic UI and PAPER features remain available |

The application must measure actual available memory and benchmark the device. Do not infer capability from CPU core count alone.

## Model routing

### PC

- Primary: Ollama `deepseek-r1:8b` (the exact manifest and model card must be checked before download).
- Critic: Ollama `qwen3:8b` only when memory headroom is sufficient.
- On a 16 GB PC, do not keep both 8B models resident simultaneously. Use one loaded model at a time, bounded context, and explicit unload/switch policy.
- If switching is too slow or memory pressure is detected, use a smaller separately approved Qwen3 variant for the critic or defer the critic turn; never silently change the configured model.

### Android

- Do not run Ollama on Android. Use llama.cpp built for Android ARM64 through the existing Kotlin + C++20/NDK boundary.
- Candidate compact models for device qualification: DeepSeek-R1-Distill-Qwen-1.5B and Qwen3-1.7B / Qwen3-4B in GGUF Q4 variants.
- Start with one small model and one inference context. Do not download or bundle weights automatically.
- The exact GGUF conversion, quantization, tokenizer compatibility, upstream model revision, and model-weight licence must be verified before enabling a candidate.
- 7B/8B mobile variants are experimental opt-in only, not the default for a 6–8 GB phone.

Model names are candidates, not guarantees of equal quality or drop-in interchangeability. Pin model revision, quantization, context size, and SHA-256 in a manifest after validation.

## Agent scheduling and memory policy

1. Keep all eight agents visible and available as role definitions.
2. Route tasks through the existing TypeScript coordinator and the existing per-run model-call budgets.
3. Serialize LLM inference on Android; default to one active model and one generation.
4. On PC, allow concurrency only after a measured memory budget proves it safe; default remains one model generation at a time.
5. Run optional Bull/Bear debate only when requested by the coordinator and device budget allows.
6. Keep deterministic indicators, risk gates, backtests and PAPER ledger logic independent of model availability.
7. If a model is unavailable, show an explicit unavailable/deferred state. Do not fabricate model output or silently call a hosted/paid provider.

## Adaptive resource controller

Collect only local operational metrics: available RAM, process memory, CPU/GPU capability, thermal status where the OS exposes it, battery state, free storage, model load time, first-token latency, tokens/second, and inference failures.

- Android: reduce context and generation budget under memory pressure; pause optional debate under thermal throttling or low battery; stop inference cleanly on owner request.
- PC: unload inactive models before switching; avoid loading two 8B models on the 16 GB baseline; preserve UI responsiveness.
- Never poll thermal sensors aggressively. Use platform APIs and conservative sampling.
- Do not promise a fixed tokens/second target across heterogeneous devices.

## Proposed initial budgets (to be tuned by device tests)

| Setting | PC Balanced | Android Balanced |
|---|---:|---:|
| Concurrent model generations | 1 | 1 |
| Default context ceiling | 4,096 tokens | 2,048 tokens |
| Default completion ceiling | 512 tokens | 256 tokens |
| Optional debate | On demand | Off by default |
| Model weight download | Owner initiated | Owner initiated |
| Model cache | One active + optional cached files | One active model file by default |

These are conservative starting limits, not hardware guarantees. The controller may lower them after a benchmark; raising them requires measured soak-test evidence.

## Android implementation boundary

- Kotlin owns lifecycle, permissions, model selection, progress, battery/thermal UX, and cancellation.
- C++20 + Android NDK owns llama.cpp integration and native inference resources.
- TypeScript remains the authoritative agent orchestration and policy layer.
- Use JNI with explicit cancellation, bounded input/output buffers, and deterministic native resource release.
- Keep GGUF weights out of APK/AAB and Git history. Store them in app-private storage after explicit user selection/download and verify SHA-256 before loading.
- Do not add Python or Termux to the runtime.

## Acceptance tests

- Unit tests: device profile selection, model manifest validation, memory-budget decisions, fallback state, cancellation, and no silent provider fallback.
- Android instrumentation: cold load, warm generation, cancellation, background/foreground lifecycle, low-memory kill/recovery, thermal/battery behavior where test hardware supports it.
- PC smoke tests: Ollama unavailable, model missing, model switch/unload, insufficient memory, and successful local-only request.
- Soak tests: repeated agent turns without unbounded RAM growth; UI remains responsive during inference.
- Verify all model output remains untrusted. Models cannot change account state, mutate PAPER positions, override deterministic risk controls, or enable LIVE execution.

## Explicitly out of scope

- Eight simultaneous model processes.
- Publicly exposing Ollama or llama.cpp inference endpoints.
- Paid cloud model or speech APIs.
- Automatic model downloads without owner consent.
- LIVE trading, exchange order permissions, deployment, or PR merge.

## Implementation sequence

1. Add a typed model manifest and runtime capability/profile service.
2. Add PC Ollama memory-aware model switching and health checks.
3. Add Android llama.cpp native build behind a feature flag; keep Android DEMO functional when native inference is absent.
4. Add bounded model router integration to the existing agent coordinator.
5. Add unit, instrumentation, and device benchmark suites.
6. Enable model downloads only after model-card, weight-license, revision, and checksum review.

## Repository implementation audit — 2026-11-30

The current Android project was inspected before adding native inference code.

### Confirmed repository state

- The Android app is a native Kotlin + Jetpack Compose application (MainActivity.kt, SkillTradeApp.kt, AgentGlobeScreen.kt), not a WebView-only shell.
- Android Gradle uses AGP 8.13.0, Kotlin 2.3.20, compile/target SDK 36, and min SDK 24.
- No externalNativeBuild, CMake project, src/main/cpp, JNI bridge, or llama.cpp source/dependency is currently present in the Android project tree.
- LocalModelRuntimePolicy, AndroidRuntimeProbe, and ModelArtifactVerifier are implemented, with unit tests. They provide capability gating and artifact integrity checks only.
- AgentGlobeScreen explicitly tells the user that llama.cpp is not connected and that the globe is a visualization, not proof of active inference.
- The current Android manifest disables cleartext traffic and backup. Do not weaken either setting for local model support.
- The existing Android build includes Google Mobile Ads and UMP as an explicitly approved dependency exception; this does not make them part of the AI runtime.

### Integration rules before the first native inference commit

1. Pin a reviewed llama.cpp source revision; do not use an unpinned main branch or download native code at build time.
2. Review the exact upstream license and all model-weight licenses separately. Keep source notices and third-party notices in the app.
3. Build only required Android ABIs (initially arm64-v8a) with CMake and Android NDK. Keep native inference behind an explicit Gradle feature flag so DEMO remains buildable without native sources.
4. Implement a narrow JNI boundary: load/unload, generate, cancel, progress, and typed error reporting. Do not expose raw native pointers to Kotlin.
5. Make model loading owner-initiated and private-storage-only. Verify manifest revision, tokenizer metadata, quantization, file size, and SHA-256 before native load.
6. Serialize generation, bound context/output, and guarantee native context/model release on cancellation and lifecycle shutdown.
7. Add native unit/smoke tests and Android instrumentation before enabling the runtime in the agent coordinator.

### Current status

**Not implemented yet:** CMake/NDK configuration, llama.cpp source pin, JNI implementation, native model loading, token generation, cancellation, and native lifecycle tests.

The first implementation must not report a model as READY merely because the device passes the resource policy or a GGUF file passes SHA-256 verification. Runtime readiness requires a successful native model load and a bounded inference smoke test.

## llama.cpp upstream selection — 2026-11-30

### Reviewed upstream revision

- Upstream: https://github.com/ggml-org/llama.cpp
- Version tag: `v0.9.0`
- Immutable source commit: `cd959bae99ff4bed22bef2604f45241c09bbb8c8`
- The annotated tag object is `c4261a74a59c5a719e8f73038e28633b08f2bea4`; the commit object reports a valid GitHub signature. Pin the commit SHA, not a moving branch name.
- Upstream core license at this revision: MIT. Third-party notices and licenses must still be reviewed for the exact build configuration and bundled components.
- Official Android guidance documents NDK/CMake cross-compilation for `arm64-v8a`, with `GGML_NATIVE=OFF`, `GGML_OPENMP=OFF`, `GGML_LLAMAFILE=OFF`, and `LLAMA_OPENSSL=OFF` for the portable CPU build.

### Compatibility finding — do not copy the sample app wholesale

The upstream `examples/llama.android` sample at the pinned revision sets `minSdk = 33`, uses CMake 3.31.6 and NDK 29, and enables additional backend options. SkillTrade currently has `minSdk = 24`, AGP 8.13.0, Kotlin 2.3.20, and no native build configuration. Copying the sample module unchanged would silently raise the minimum Android version and add build/runtime complexity. Keep SkillTrade's existing minimum SDK unless a tested native dependency proves otherwise; do not alter it without an explicit compatibility decision.

### Selected integration approach

1. Pin upstream source to the exact commit above and provision it as a reviewed local third-party source directory before invoking Gradle. Do not fetch a moving upstream branch during the Android build.
2. Build only the `arm64-v8a` CPU backend first. Do not enable KleidiAI, OpenMP, Vulkan, OpenCL, or vendor-specific accelerators in the first integration.
3. Link the minimal `llama` target from CMake into a SkillTrade-owned JNI shared library; avoid importing the upstream demo app or its UI dependencies.
4. Keep the JNI surface narrow and Kotlin-owned lifecycle explicit. One native model/context at a time; no raw native pointers escape into UI code.
5. Preserve `minSdk = 24` provisionally. Validate the actual native binary against API 24 and the app's ABI/build matrix before claiming support. If the pinned upstream requires a higher API level, report the exact evidence and request a product compatibility decision rather than silently changing it.
6. Include the upstream MIT notice and applicable third-party notices in the app's legal/third-party notices. Model-weight licenses remain separate and must be reviewed independently.

### Evidence and limitations

- The upstream Android guide documents a supported Android NDK route and the relevant portable CPU flags: https://github.com/ggml-org/llama.cpp/blob/cd959bae99ff4bed22bef2604f45241c09bbb8c8/docs/android.md
- The upstream sample's `minSdk = 33` is a property of that sample app/module, not proof that every minimal JNI integration needs API 33.
- This is a reviewed source selection and integration decision, not a claim that the source has already been imported, compiled, or executed in SkillTrade.


## Android llama.cpp implementation status — 2026-11-30

This section supersedes the earlier pre-integration audit above. The earlier audit is retained as a dated record of the repository state before JNI work began.

### Implemented in the repository

- Pinned llama.cpp as a Git submodule at upstream commit `cd959bae99ff4bed22bef2604f45241c09bbb8c8` (v0.9.0).
- Added an opt-in Android NDK/CMake build. The standard DEMO build remains independent of the native toolchain; enable the native debug build explicitly with `-PSKILLTRADE_ENABLE_LLAMA_CPP=true`.
- Added a SkillTrade-owned C++20 JNI library with bounded model/context setup, generation, cancellation, unload, and version access.
- Added the Kotlin `NativeLlamaRuntime` wrapper with process-wide serialization, app-private model storage, SHA-256 verification before load, bounded context/output/thread settings, and explicit close/unload.
- Added Android instrumentation coverage for native library loading when enabled and for the disabled default DEMO configuration.
- Native build configuration currently accepts `arm64-v8a` and `x86_64`; x86_64 is the ABI exercised by the successful emulator workflow.

### CI evidence

The following workflow runs completed successfully for commit `15c857d6800774de6f84045d55d3b6a921688171`:

- Android Native llama.cpp Emulator Test — run `46487605060`; native build, JNI library load smoke test, and Android instrumentation job succeeded on an x86_64 API 36 emulator.
- Android Emulator Tests — run `46487605268`; Android self-test, unit tests, Room integration, and PAPER integration job succeeded on an API 36 emulator.
- CI — run `46487605116`; successful.
- Docker Image Smoke — run `46487605051`; successful.
- Secret Scanning — run `46487605178`; successful.

These runs validate the native build and library-load path, not a full GGUF inference session. The native instrumentation smoke test checks that the JNI library loads and returns a non-empty llama.cpp version. No verified GGUF model was supplied to the test, so cold model load, prompt tokenization, generated output, cancellation during real inference, and memory/thermal behavior remain unverified.

### Remaining work before connecting Android agents

1. Define a versioned GGUF manifest including exact upstream model revision, conversion source, quantization, tokenizer metadata, license, expected file size, and SHA-256.
2. Add strict manifest validation and safe owner-initiated model import into app-private storage. Do not auto-download or bundle weights.
3. Add an instrumented test using a small, legally reviewed GGUF fixture that verifies model load, a bounded deterministic prompt, non-empty generated output, cancellation, and unload. Keep model weights out of Git and APK artifacts; use a controlled CI fixture mechanism only if its licensing and provenance are approved.
4. Benchmark cold/warm load, first-token latency, tokens/second, peak memory, cancellation, and repeated-run stability on x86_64 emulator and a physical ARM64 device.
5. Only after those tests pass, connect `NativeLlamaRuntime` to the existing agent coordinator behind explicit owner-controlled enablement.

### Safety and release status

- PAPER/DEMO only; no LIVE execution or exchange order access.
- No deployment, PR merge, or release APK was produced by these checks.
- The CI workflow uses `connectedDebugAndroidTest` to run emulator instrumentation; it does not publish an APK artifact.
- Keep the native feature opt-in until a real model-backed inference test and device qualification pass.
