# SkillTrade Android local inference — llama.cpp JNI

## Source pin

- Upstream: https://github.com/ggml-org/llama.cpp
- Tag: `v0.9.0`
- Pinned commit: `cd959bae99ff4bed22bef2604f45241c09bbb8c8`
- Submodule path: `android/third_party/llama.cpp`
- Core upstream license at this revision: MIT. Review the exact third-party notices and model-weight license separately before redistribution.

The source is pinned as a Git submodule. Do not change it to a moving branch or fetch upstream source during Gradle configuration.

## Build policy

The native runtime is opt-in. Normal Android DEMO and emulator checks do not require the NDK or compile llama.cpp.

Initialize the exact pinned source:

```bash
git submodule update --init --recursive
```

Enable the native debug build locally:

```bash
cd android
./gradlew -PSKILLTRADE_ENABLE_LLAMA_CPP=true clean connectedDebugAndroidTest
```

Windows PowerShell:

```powershell
cd android
./gradlew.bat -PSKILLTRADE_ENABLE_LLAMA_CPP=true clean connectedDebugAndroidTest
```

Required native toolchain:
- Android NDK `27.2.12479018`
- CMake `3.22.1`
- Android SDK platform 36
- JDK 21
- ARM64 phone ABI (`arm64-v8a`) and x86_64 emulator ABI

The optional native workflow is manually triggered as **Android Native llama.cpp Emulator Test**. It creates only the temporary debug install needed by the emulator and does not upload or publish an APK artifact.

## Runtime contract

- Kotlin owns model verification, storage boundary, lifecycle and serialized calls.
- JNI exposes only load, generate, cancel, unload and version operations. Native pointers never cross the JNI boundary.
- The model must be inside app-private storage and pass the existing SHA-256 verifier before native loading.
- One model/context and one generation are allowed at a time.
- Context is bounded to 512–4096 tokens; completion is bounded to 256 tokens.
- CPU inference only; GPU offload is disabled.
- Cancellation is exposed through llama.cpp's CPU decode abort callback.
- Model files are never committed, bundled into APKs, or downloaded automatically.
- The first JNI milestone returns a completed text result. Token streaming, chat-template application, model metadata compatibility checks, benchmarks and agent-coordinator integration are separate follow-up work.

## Honest test boundary

The emulator smoke test verifies that the native library loads for the emulator ABI when the opt-in build is enabled. It does not prove model generation without a separately supplied, owner-approved GGUF model. Full generation validation must use a reviewed model manifest (revision, quantization, tokenizer compatibility, license and SHA-256) on a physical ARM64 device and/or a matching emulator with a test model supplied outside Git.
