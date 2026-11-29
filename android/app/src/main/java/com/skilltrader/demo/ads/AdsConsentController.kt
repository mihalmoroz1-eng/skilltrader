package com.skilltrader.demo.ads

import android.app.Activity
import android.content.Context
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform

data class ConsentSnapshot(
    val canRequestAds: Boolean = false,
    val privacyOptionsRequired: Boolean = false,
    val message: String? = null
)

class AdsConsentController(context: Context) {
    private val consentInformation = UserMessagingPlatform.getConsentInformation(context)

    fun refresh(activity: Activity, onComplete: (ConsentSnapshot) -> Unit) {
        val requestParameters = ConsentRequestParameters.Builder().build()

        consentInformation.requestConsentInfoUpdate(
            activity,
            requestParameters,
            {
                UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) { formError ->
                    onComplete(snapshot(formError?.message))
                }
            },
            { requestError ->
                // Previously stored UMP consent may still allow requests after a network error.
                onComplete(snapshot("Не удалось обновить настройки согласия: ${requestError.message}"))
            }
        )
    }

    fun showPrivacyOptions(activity: Activity, onComplete: (ConsentSnapshot) -> Unit) {
        UserMessagingPlatform.showPrivacyOptionsForm(activity) { formError ->
            onComplete(snapshot(formError?.message))
        }
    }

    private fun snapshot(message: String? = null): ConsentSnapshot {
        return ConsentSnapshot(
            canRequestAds = consentInformation.canRequestAds(),
            privacyOptionsRequired = consentInformation.privacyOptionsRequirementStatus ==
                ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED,
            message = message
        )
    }
}
