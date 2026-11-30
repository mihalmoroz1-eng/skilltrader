package com.skilltrader.demo.ai

import com.skilltrader.demo.BuildConfig

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NativeLlamaRuntimeInstrumentedTest {
    @Test
    fun nativeLibraryLoadsOnTheTargetAbiWhenFeatureIsEnabled() {
        assumeTrue("Native llama.cpp is opt-in for debug builds.", BuildConfig.LLAMA_CPP_ENABLED)

        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val runtime = NativeLlamaRuntime(File(context.filesDir, "models"))

        try {
            assertTrue(runtime.nativeVersion().isNotBlank())
        } finally {
            kotlinx.coroutines.runBlocking {
                runtime.close()
            }
        }
    }

    @Test
    fun standardDemoBuildKeepsNativeRuntimeDisabled() {
        if (!BuildConfig.LLAMA_CPP_ENABLED) {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            val runtime = NativeLlamaRuntime(File(context.filesDir, "models"))
            assertFalse(runtime.isEnabled)
        }
    }
}
