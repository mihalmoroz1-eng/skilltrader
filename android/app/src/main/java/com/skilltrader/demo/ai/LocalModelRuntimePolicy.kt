package com.skilltrader.demo.ai

enum class DeviceThermalState {
    NOMINAL,
    FAIR,
    SERIOUS,
    CRITICAL,
    UNKNOWN
}

data class AndroidRuntimeSnapshot(
    val totalMemoryBytes: Long,
    val availableMemoryBytes: Long,
    val cpuCores: Int,
    val arm64: Boolean,
    val batterySaver: Boolean,
    val thermalState: DeviceThermalState
)

enum class LocalRuntimeStatus {
    READY,
    PAUSED
}

data class LocalModelRuntimePlan(
    val status: LocalRuntimeStatus,
    val primaryModel: String?,
    val criticModel: String?,
    val maxContextTokens: Int,
    val maxCompletionTokens: Int,
    val maxConcurrentGenerations: Int = 1,
    val unloadBetweenRoles: Boolean = true,
    val reason: String? = null
)

object LocalModelRuntimePolicy {
    private const val GIB = 1024L * 1024L * 1024L
    private const val MIN_TOTAL_MEMORY = 6L * GIB
    private const val MIN_AVAILABLE_MEMORY = 3_500_000_000L

    fun select(snapshot: AndroidRuntimeSnapshot): LocalModelRuntimePlan {
        require(snapshot.totalMemoryBytes > 0L) { "Total memory must be positive" }
        require(snapshot.availableMemoryBytes >= 0L) { "Available memory cannot be negative" }
        require(snapshot.availableMemoryBytes <= snapshot.totalMemoryBytes) {
            "Available memory cannot exceed total memory"
        }
        require(snapshot.cpuCores > 0) { "CPU core count must be positive" }

        fun paused(reason: String) = LocalModelRuntimePlan(
            status = LocalRuntimeStatus.PAUSED,
            primaryModel = null,
            criticModel = null,
            maxContextTokens = 2_048,
            maxCompletionTokens = 256,
            reason = reason
        )

        if (!snapshot.arm64) return paused("unsupported_architecture")
        if (snapshot.totalMemoryBytes < MIN_TOTAL_MEMORY ||
            snapshot.availableMemoryBytes < MIN_AVAILABLE_MEMORY
        ) return paused("insufficient_memory")
        if (snapshot.cpuCores < 4) return paused("insufficient_cpu")
        if (snapshot.thermalState == DeviceThermalState.SERIOUS ||
            snapshot.thermalState == DeviceThermalState.CRITICAL
        ) return paused("thermal_pressure")
        if (snapshot.batterySaver) return paused("battery_saver")

        return LocalModelRuntimePlan(
            status = LocalRuntimeStatus.READY,
            primaryModel = "deepseek-r1-distill-qwen-1.5b-gguf",
            criticModel = "qwen3-1.7b-gguf",
            maxContextTokens = 2_048,
            maxCompletionTokens = 256
        )
    }
}
