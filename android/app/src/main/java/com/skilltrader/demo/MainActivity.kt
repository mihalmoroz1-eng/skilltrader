package com.skilltrader.demo

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import com.skilltrader.demo.ads.AdsConsentController
import com.skilltrader.demo.ads.AdsManager
import com.skilltrader.demo.ads.ConsentSnapshot
import com.skilltrader.demo.data.local.SkillTradeDatabase
import com.skilltrader.demo.ui.SkillTradeApp

class MainActivity : ComponentActivity() {
    private val consentSnapshot = mutableStateOf(ConsentSnapshot())
    private val adsReady = mutableStateOf(false)

    private lateinit var consentController: AdsConsentController
    private lateinit var adsManager: AdsManager

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val database = SkillTradeDatabase.get(applicationContext)
        consentController = AdsConsentController(applicationContext)
        adsManager = AdsManager(applicationContext)

        setContent {
            SkillTradeApp(
                database = database,
                adsManager = adsManager,
                adsReady = adsReady.value,
                consent = consentSnapshot.value,
                onShowPrivacyOptions = ::showPrivacyOptions
            )
        }

        consentController.refresh(this) { snapshot ->
            consentSnapshot.value = snapshot
            if (snapshot.canRequestAds) {
                adsManager.initialize {
                    adsReady.value = true
                }
            }
        }
    }

    private fun showPrivacyOptions() {
        consentController.showPrivacyOptions(this) { snapshot ->
            consentSnapshot.value = snapshot
            if (snapshot.canRequestAds) {
                adsManager.initialize {
                    adsReady.value = true
                }
            } else {
                adsReady.value = false
            }
        }
    }
}
