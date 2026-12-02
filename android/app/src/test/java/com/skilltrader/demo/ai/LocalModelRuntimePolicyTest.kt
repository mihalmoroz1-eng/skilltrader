package com.skilltrader.demo.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class LocalModelRuntimePolicyTest {
    private val balancedDevice = AndroidRuntimeSnapshot(
        totalMemoryBytes = 8L * 1024L * 1024L * 1024L,
        availableMemoryBytes = 4L * 1024L * 1024L * 1024L,
        cpuCores = 8,
        arm64 = true,
        batterySaver = false,
        thermalState = DeviceThermalState.NOMINAL
    )

    @Test
    fun selectsCompactModelsOnBalancedArm64Device() {
        val plan = LocalModelRuntimePolicy.select(balancedDevice)

        assertEquals(LocalRuntimeStatus.READY, plan.status)
        assertEquals("deepseek-r1-distill-qwen-1.5b-gguf", plan.primaryModel)
        assertEquals("qwen3-1.7b-gguf", plan.criticModel)
        assertEquals(1, plan.maxConcurrentGenerations)
        assertEquals(2_048, plan.maxContextTokens)
        assertEquals(256, plan.maxCompletionTokens)
        assertNotNull(plan.primaryModel)
    }

    @Test
    fun pausesWhenMemoryIsInsufficient() {
        val plan = LocalModelRuntimePolicy.select(
            balancedDevice.copy(
                totalMemoryBytes = 4L * 1024L * 1024L * 1024L,
                availableMemoryBytes = 2L * 1024L * 1024L * 1024L
            )
        )

        assertEquals(LocalRuntimeStatus.PAUSED, plan.status)
        assertEquals("insufficient_memory", plan.reason)
        assertNull(plan.primaryModel)
        assertNull(plan.criticModel)
    }

    @Test
    fun pausesForUnsupportedAbiLowCpuBatterySaverAndThermalPressure() {
        assertEquals(
            "unsupported_architecture",
            LocalModelRuntimePolicy.select(balancedDevice.copy(arm64 = false)).reason
        )
        assertEquals(
            "insufficient_cpu",
            LocalModelRuntimePolicy.select(balancedDevice.copy(cpuCores = 2)).reason
        )
        assertEquals(
            "battery_saver",
            LocalModelRuntimePolicy.select(balancedDevice.copy(batterySaver = true)).reason
        )
        assertEquals(
            "thermal_pressure",
            LocalModelRuntimePolicy.select(
                balancedDevice.copy(thermalState = DeviceThermalState.CRITICAL)
            ).reason
        )
    }

    @Test
    fun rejectsInvalidResourceSnapshots() {
        try {
            LocalModelRuntimePolicy.select(balancedDevice.copy(availableMemoryBytes = -1L))
            throw AssertionError("Expected invalid memory snapshot to be rejected")
        } catch (_: IllegalArgumentException) {
            // Expected.
        }
    }
}
