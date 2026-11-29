package com.skilltrader.demo.ads

import android.app.Activity
import android.content.Context
import android.util.Log
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.skilltrader.demo.R

class AdsManager(context: Context) {
    private val appContext = context.applicationContext
    private val preferences = appContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    private val lock = Any()
    private val readyCallbacks = mutableListOf<() -> Unit>()

    @Volatile
    private var initialized = false

    @Volatile
    private var consentAllowed = false

    private var initializing = false
    private var interstitialAd: InterstitialAd? = null
    private var rewardedAd: RewardedAd? = null

    fun updateConsent(allowed: Boolean) {
        val shouldLoadAds = synchronized(lock) {
            val changed = consentAllowed != allowed
            consentAllowed = allowed
            if (!allowed) {
                interstitialAd = null
                rewardedAd = null
            }
            changed && allowed && initialized
        }
        if (shouldLoadAds) {
            loadInterstitial()
            loadRewarded()
        }
    }

    fun initialize(onReady: () -> Unit) {
        var shouldStartInitialization = false
        var alreadyInitialized = false
        synchronized(lock) {
            if (initialized) {
                alreadyInitialized = true
            } else {
                readyCallbacks += onReady
                if (!initializing) {
                    initializing = true
                    shouldStartInitialization = true
                }
            }
        }
        if (alreadyInitialized) {
            onReady()
            return
        }
        if (!shouldStartInitialization) return

        try {
            MobileAds.initialize(appContext) {
                synchronized(lock) {
                    initialized = true
                    initializing = false
                }
                if (consentAllowed) {
                    loadInterstitial()
                    loadRewarded()
                }
                val callbacks = synchronized(lock) {
                    readyCallbacks.toList().also { readyCallbacks.clear() }
                }
                callbacks.forEach { callback -> callback() }
            }
        } catch (error: RuntimeException) {
            Log.e(TAG, "Google Mobile Ads initialization failed: ${error.message}", error)
            synchronized(lock) {
                initializing = false
                readyCallbacks.clear()
            }
        }
    }

    fun showInterstitial(activity: Activity): Boolean {
        if (!consentAllowed) return false

        val now = System.currentTimeMillis()
        val lastShown = preferences.getLong(KEY_LAST_INTERSTITIAL, 0L)
        if (!AdFrequencyPolicy.canShowInterstitial(now, lastShown)) return false

        val ad = synchronized(lock) {
            if (!consentAllowed) return false
            interstitialAd.also { interstitialAd = null }
        } ?: return false
        ad.fullScreenContentCallback = object : FullScreenContentCallback() {
            override fun onAdDismissedFullScreenContent() {
                loadInterstitial()
            }

            override fun onAdFailedToShowFullScreenContent(error: AdError) {
                Log.w(TAG, "Interstitial could not be shown: ${error.message}")
                loadInterstitial()
            }
        }

        return try {
            ad.show(activity)
            preferences.edit().putLong(KEY_LAST_INTERSTITIAL, now).apply()
            true
        } catch (error: RuntimeException) {
            Log.w(TAG, "Interstitial show failed: ${error.message}", error)
            loadInterstitial()
            false
        }
    }

    fun showRewarded(activity: Activity, onReward: (amount: Int, type: String) -> Unit): Boolean {
        if (!consentAllowed) return false

        val ad = synchronized(lock) {
            if (!consentAllowed) return false
            rewardedAd.also { rewardedAd = null }
        } ?: run {
            loadRewarded()
            return false
        }
        ad.fullScreenContentCallback = object : FullScreenContentCallback() {
            override fun onAdDismissedFullScreenContent() {
                loadRewarded()
            }

            override fun onAdFailedToShowFullScreenContent(error: AdError) {
                Log.w(TAG, "Rewarded ad could not be shown: ${error.message}")
                loadRewarded()
            }
        }

        return try {
            ad.show(activity) { rewardItem ->
                onReward(rewardItem.amount, rewardItem.type)
            }
            true
        } catch (error: RuntimeException) {
            Log.w(TAG, "Rewarded ad show failed: ${error.message}", error)
            loadRewarded()
            false
        }
    }

    private fun loadInterstitial() {
        if (!initialized || !consentAllowed) return
        InterstitialAd.load(
            appContext,
            appContext.getString(R.string.admob_interstitial_unit_id),
            AdRequest.Builder().build(),
            object : InterstitialAdLoadCallback() {
                override fun onAdLoaded(ad: InterstitialAd) {
                    synchronized(lock) {
                        if (consentAllowed) interstitialAd = ad
                    }
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    interstitialAd = null
                    Log.w(TAG, "Interstitial request failed: ${error.message}")
                }
            }
        )
    }

    private fun loadRewarded() {
        if (!initialized || !consentAllowed) return
        RewardedAd.load(
            appContext,
            appContext.getString(R.string.admob_rewarded_unit_id),
            AdRequest.Builder().build(),
            object : RewardedAdLoadCallback() {
                override fun onAdLoaded(ad: RewardedAd) {
                    synchronized(lock) {
                        if (consentAllowed) rewardedAd = ad
                    }
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    rewardedAd = null
                    Log.w(TAG, "Rewarded request failed: ${error.message}")
                }
            }
        )
    }

    companion object {
        private const val TAG = "SkillTradeAds"
        private const val PREFERENCES_NAME = "skilltrade_ad_policy"
        private const val KEY_LAST_INTERSTITIAL = "last_interstitial_shown_at"
    }
}
