package com.skilltrader.demo.ads

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdFrequencyPolicyTest {
    @Test
    fun firstInterstitialCanBeShown() {
        assertTrue(AdFrequencyPolicy.canShowInterstitial(10_000L, 0L))
    }

    @Test
    fun interstitialIsBlockedBeforeFifteenMinutes() {
        val lastShown = 1_000_000L
        assertFalse(
            AdFrequencyPolicy.canShowInterstitial(
                lastShown + AdFrequencyPolicy.INTERSTITIAL_MIN_INTERVAL_MS - 1L,
                lastShown
            )
        )
    }

    @Test
    fun interstitialIsAllowedAtFifteenMinuteBoundary() {
        val lastShown = 1_000_000L
        assertTrue(
            AdFrequencyPolicy.canShowInterstitial(
                lastShown + AdFrequencyPolicy.INTERSTITIAL_MIN_INTERVAL_MS,
                lastShown
            )
        )
    }

    @Test
    fun clockRollbackDoesNotBypassFrequencyLimit() {
        assertFalse(AdFrequencyPolicy.canShowInterstitial(900L, 1_000L))
    }

    @Test
    fun negativeTimestampsAreRejected() {
        assertFalse(AdFrequencyPolicy.canShowInterstitial(-1L, 0L))
        assertFalse(AdFrequencyPolicy.canShowInterstitial(10L, -1L))
    }
}
