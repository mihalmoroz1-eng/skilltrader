# SkillTrade Android — native migration

## Current Android target

The Android module is migrating from a generated Capacitor shell to a native Kotlin + Jetpack Compose application. The native app is intentionally DEMO/PAPER-only at this stage.

- Android Gradle Plugin 8.13.0, Gradle 8.14.3, Kotlin 2.3.20 and Compose compiler plugin 2.3.20.
- Compose BOM 2025.10.00; Activity Compose 1.11.0; Core KTX 1.17.0; Lifecycle 2.10.0.
- Compile SDK 36; target SDK 36; minimum SDK 24.
- Room local database for market seed data, virtual account, positions and events.
- The Android assets folder contains the synthetic offline seed catalogue.
- No exchange credentials, private exchange API, real orders, withdrawals or LIVE mode.
- Google Mobile Ads SDK and UMP are the only approved non-MIT/Apache dependency exception.
- No mediation SDKs.

Kotlin's Compose compiler Gradle plugin is pinned to the same Kotlin version. KSP is pinned separately for Room annotation processing.

## Build locally

Requirements: Windows 11 / Linux, JDK 21, Android SDK Platform 36 and Build Tools 36.0.0.

Windows PowerShell:

    cd android
    .\gradlew.bat --no-daemon clean selfTest
    .\gradlew.bat --no-daemon assembleDebug

Linux:

    cd android
    ./gradlew --no-daemon clean selfTest
    ./gradlew --no-daemon assembleDebug

Expected debug APK: app/build/outputs/apk/debug/app-debug.apk.

Run the on-device Room/PAPER integration suite on an API 36 emulator:

    .\gradlew.bat --no-daemon connectedDebugAndroidTest

The GitHub workflow runs this test using an x86_64 Google APIs emulator after enabling KVM.

Debug builds use Google's official test AdMob app and ad-unit IDs. They must never be treated as monetized production builds.

## Release signing

Create and securely back up an upload keystore on the developer's own computer. Never commit the keystore or passwords to Git.

Generate a key with JDK keytool (it will prompt for passwords; do not put passwords in shell history). In PowerShell, store it outside the repository:

    $keys = Join-Path $env:USERPROFILE "Documents\SkillTradeKeys"
    New-Item -ItemType Directory -Force -Path $keys | Out-Null
    keytool -genkeypair -v -keystore (Join-Path $keys "skilltrade-upload.jks") -alias skilltrade-upload -keyalg RSA -keysize 4096 -validity 10000

Set SKILLTRADE_UPLOAD_STORE_FILE to the absolute path of this file. Store the keystore outside the repository and keep a separate encrypted backup. Never commit it, put it in a GitHub artifact, or send it in chat.

Set these environment variables in the local release shell:

- SKILLTRADE_UPLOAD_STORE_FILE
- SKILLTRADE_UPLOAD_STORE_PASSWORD
- SKILLTRADE_UPLOAD_KEY_ALIAS
- SKILLTRADE_UPLOAD_KEY_PASSWORD
- VERSION_CODE (positive integer, strictly higher than every previously uploaded version)

Set the real values issued by the developer's AdMob account:

- ADMOB_APP_ID
- ADMOB_BANNER_UNIT_ID
- ADMOB_INTERSTITIAL_UNIT_ID
- ADMOB_REWARDED_UNIT_ID

Release tasks deliberately fail when signing values are missing, ad IDs are still Google's test IDs, or ID formats are invalid.

PowerShell release build:

    cd android
    .\gradlew.bat --no-daemon clean bundleRelease

Linux release build:

    cd android
    ./gradlew --no-daemon clean bundleRelease

Expected AAB: android/app/build/outputs/bundle/release/app-release.aab.

Keep the upload keystore and its backup separate from the Play App Signing key managed by Google Play. Do not upload signing material to GitHub Actions.

## Upload to Google Play Internal testing

The first app setup and first binary upload must be completed manually in Play Console. The Play app must exist, and its initial build must have been uploaded before Fastlane Supply can connect to it.

For subsequent uploads, Fastlane Supply is an optional MIT-licensed command-line release tool. It is not an Android runtime dependency. Use Ruby 3.2+ and install a pinned release:

    gem install fastlane -v 2.241.2
    fastlane --version

Create a Google Play Developer API service account in a Google Cloud project, enable the Google Play Developer API, invite the service account in Play Console → Users and permissions, and grant only the release permissions needed for Internal and Closed testing. Do not grant Production release permissions to this account. Save the downloaded JSON credential outside the repository; never commit or upload it.

PowerShell example after the app has been created and its first build uploaded:

    $env:PLAY_API_JSON = Join-Path $env:USERPROFILE "Documents\SkillTradeKeys\play-api.json"
    fastlane supply --aab "android/app/build/outputs/bundle/release/app-release.aab" --track internal --package_name com.skilltrader.demo --json_key "$env:PLAY_API_JSON" --release_status draft --skip_upload_metadata true --skip_upload_changelogs true --skip_upload_images true --skip_upload_screenshots true

This uploads a draft release to the Internal track; it does not promote to Closed or Production. Review the release in Play Console and manually complete the Internal release when ready. A service-account JSON file is a credential, not an ordinary configuration file; keep it in a user-only folder and remove it from any temporary build workspace after use.

## Ad behaviour

- Adaptive banner is rendered in a dedicated layout region and does not overlap controls.
- Interstitial is eligible only during top-level navigation and is rate-limited to one display per 15 minutes. It is not triggered by opening/closing PAPER positions or confirming a signal.
- Rewarded video is optional and unlocks a non-essential synthetic DEMO summary for 24 hours. It does not unlock trading, risk controls, or essential functionality.
- UMP consent information is refreshed on every app launch. Ads are loaded only after canRequestAds() returns true. The privacy options entry point is shown when UMP reports it is required.
- Ad loading and presentation are blocked when consent is not granted or withdrawn. Debug uses official test IDs. Production builds reject test IDs.

The AdMob publisher must create and publish the relevant EEA/UK/Swiss privacy messages in AdMob Privacy & messaging before production ad requests.

## Data and privacy policy

The current native DEMO build stores only its synthetic market catalogue and local PAPER simulation data on the device. It does not connect to exchange accounts. Google Mobile Ads and UMP may process device and advertising data subject to the user's consent choices and Google policies.

Privacy policy draft: docs/privacy-policy.md. Before public release, verify all Play Console Data safety answers against the exact Google SDK configuration and add the developer's privacy contact details to the Play listing.

## Google Play release path

1. Create the Play Console app using the final, owner-approved application ID.
2. Upload the signed AAB to Internal testing.
3. Validate install, consent, test-ad behaviour, crashes, data disclosures and the upload certificate.
4. Proceed to Closed testing after internal checks pass.
5. Submit Production only after Play policy, Data safety, store listing, privacy policy and testing gates are complete.
