package com.skilltrader.demo.ai

import android.content.Context
import com.skilltrader.demo.BuildConfig
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Owner-controlled local inference runtime backed by the pinned llama.cpp JNI library.
 *
 * The native library is optional in normal DEMO builds. Enable it explicitly with
 * SKILLTRADE_ENABLE_LLAMA_CPP=true after initializing the pinned Git submodule.
 */
class NativeLlamaRuntime(context: Context) {
    private val privateModelDirectory = File(context.applicationContext.filesDir, "models")

    @Volatile
    private var modelLoaded = false

    val isEnabled: Boolean
        get() = BuildConfig.LLAMA_CPP_ENABLED

    init {
        if (isEnabled) {
            System.loadLibrary(NATIVE_LIBRARY)
        }
    }

    suspend fun loadModel(
        modelFile: File,
        manifest: LocalModelManifest,
        contextTokens: Int = manifest.contextLength,
        threadCount: Int = defaultThreadCount()
    ): ModelArtifactVerification = PROCESS_MUTEX.withLock {
        checkEnabled()
        require(contextTokens in MIN_CONTEXT_TOKENS..manifest.contextLength &&
            contextTokens <= MAX_CONTEXT_TOKENS
        ) {
            "Context size must be between $MIN_CONTEXT_TOKENS and the reviewed manifest limit."
        }
        require(threadCount in 1..MAX_THREADS) {
            "Thread count must be between 1 and $MAX_THREADS."
        }

        check(privateModelDirectory.isDirectory || privateModelDirectory.mkdirs()) {
            "Could not create the app-private model directory."
        }
        val verification = ModelArtifactVerifier.verify(
            modelFile = modelFile,
            privateModelDirectory = privateModelDirectory,
            manifest = manifest
        )
        if (verification !is ModelArtifactVerification.Verified) {
            return@withLock verification
        }

        check(activeRuntime == null || activeRuntime === this) {
            "Another NativeLlamaRuntime instance owns the process-wide llama.cpp engine."
        }
        withContext(Dispatchers.IO) {
            nativeUnloadModel()
            modelLoaded = false
            check(nativeLoadModel(
                modelFile.canonicalPath,
                contextTokens,
                threadCount
            )) { "Native llama.cpp refused to load the model." }
            modelLoaded = true
            activeRuntime = this@NativeLlamaRuntime
        }
        verification
    }

    suspend fun generate(
        prompt: String,
        maxCompletionTokens: Int = DEFAULT_COMPLETION_TOKENS
    ): String = PROCESS_MUTEX.withLock {
        checkEnabled()
        check(activeRuntime === this && modelLoaded) {
            "This runtime does not own a loaded local GGUF model."
        }
        require(prompt.isNotBlank()) { "Prompt cannot be blank." }
        require(maxCompletionTokens in 1..MAX_COMPLETION_TOKENS) {
            "Completion token limit must be between 1 and $MAX_COMPLETION_TOKENS."
        }

        withContext(Dispatchers.IO) {
            nativeGenerate(prompt, maxCompletionTokens)
        }
    }

    /**
     * Requests cancellation without waiting for the generation mutex.
     * llama.cpp observes the request through its CPU decode abort callback.
     */
    fun cancel() {
        if (isEnabled && activeRuntime === this && modelLoaded) {
            nativeCancel()
        }
    }

    suspend fun unloadModel() = PROCESS_MUTEX.withLock {
        if (isEnabled && activeRuntime === this) {
            withContext(Dispatchers.IO) {
                nativeUnloadModel()
            }
            activeRuntime = null
        }
        modelLoaded = false
    }

    suspend fun close() = unloadModel()

    fun nativeVersion(): String {
        checkEnabled()
        return nativeVersionInternal()
    }

    private fun checkEnabled() {
        check(isEnabled) {
            "Local llama.cpp is disabled. Enable SKILLTRADE_ENABLE_LLAMA_CPP and rebuild the debug app."
        }
    }

    private external fun nativeLoadModel(
        modelPath: String,
        contextTokens: Int,
        threadCount: Int
    ): Boolean

    private external fun nativeGenerate(prompt: String, maxTokens: Int): String

    private external fun nativeCancel()

    private external fun nativeUnloadModel()

    private external fun nativeVersionInternal(): String

    private companion object {
        val PROCESS_MUTEX = Mutex()

        @Volatile
        var activeRuntime: NativeLlamaRuntime? = null

        const val NATIVE_LIBRARY = "skilltrade_llama_jni"
        const val MIN_CONTEXT_TOKENS = 512
        const val DEFAULT_CONTEXT_TOKENS = 2_048
        const val MAX_CONTEXT_TOKENS = 4_096
        const val DEFAULT_COMPLETION_TOKENS = 256
        const val MAX_COMPLETION_TOKENS = 256
        const val MAX_THREADS = 8

        fun defaultThreadCount(): Int = Runtime.getRuntime()
            .availableProcessors()
            .div(2)
            .coerceIn(1, 4)
    }
}
