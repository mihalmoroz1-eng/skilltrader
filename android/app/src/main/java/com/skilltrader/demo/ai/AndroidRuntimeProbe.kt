package com.skilltrader.demo.ai

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.PowerManager

object AndroidRuntimeProbe {
    fun read(context: Context): AndroidRuntimeSnapshot {
        val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val memory = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memory)

        return AndroidRuntimeSnapshot(
            totalMemoryBytes = memory.totalMem,
            availableMemoryBytes = memory.availMem,
            cpuCores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1),
            arm64 = Build.SUPPORTED_ABIS.any { it.equals("arm64-v8a", ignoreCase = true) },
            batterySaver = powerManager.isPowerSaveMode,
            thermalState = readThermalState(powerManager)
        )
    }

    private fun readThermalState(powerManager: PowerManager): DeviceThermalState {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return DeviceThermalState.UNKNOWN
        }

        return when (powerManager.currentThermalStatus) {
            PowerManager.THERMAL_STATUS_NONE,
            PowerManager.THERMAL_STATUS_LIGHT -> DeviceThermalState.NOMINAL
            PowerManager.THERMAL_STATUS_MODERATE -> DeviceThermalState.FAIR
            PowerManager.THERMAL_STATUS_SEVERE -> DeviceThermalState.SERIOUS
            PowerManager.THERMAL_STATUS_CRITICAL,
            PowerManager.THERMAL_STATUS_EMERGENCY,
            PowerManager.THERMAL_STATUS_SHUTDOWN -> DeviceThermalState.CRITICAL
            else -> DeviceThermalState.UNKNOWN
        }
    }
}
