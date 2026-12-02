package com.skilltrader.demo.ads

object AdFrequencyPolicy {
    const val INTERSTITIAL_MIN_INTERVAL_MS: Long = 15L * 60L * 1000L

    fun canShowInterstitial(nowMillis: Long, lastShownMillis: Long): Boolean {
        if (nowMillis < 0L || lastShownMillis < 0L) return false
        if (lastShownMillis == 0L) return true
        if (nowMillis < lastShownMillis) return false
        return nowMillis - lastShownMillis >= INTERSTITIAL_MIN_INTERVAL_MS
    }
}
