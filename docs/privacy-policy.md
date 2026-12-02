# SkillTrade — Privacy Policy

**Last updated:** 29 November 2026

SkillTrade provides a local DEMO/PAPER trading research interface. This policy describes the current native Android DEMO implementation. The policy must be reviewed again before production if backend connectivity, analytics, additional SDKs or other data processing are introduced.

## Information stored on your device

The current native DEMO build stores the following information locally using Android Room and application preferences:

- the bundled synthetic demonstration instrument catalogue;
- the virtual PAPER account balance and simulated positions;
- local event timestamps and non-real trading simulation records;
- a local timestamp used to enforce the interstitial-ad frequency limit;
- the expiration time for an optional demonstration insight reward.

These records are not sent to an exchange. The app does not request exchange API keys, passwords, private account access, payment card information or permission to place real exchange orders.

You can remove locally stored application data using Android system settings or uninstall the application.

## Advertising and consent

The application integrates Google Mobile Ads SDK and Google User Messaging Platform (UMP). If ads are eligible under the user's consent choices, Google may process information such as device identifiers, IP address, ad requests, ad impressions, ad interactions, diagnostic information and consent signals to provide, measure and protect advertising services. The exact data processed depends on Google's services, the configured messages, regional requirements and the user's choices.

The app requests an update of consent information at app launch. Advertising requests are made only when UMP reports that ads can be requested. Where UMP requires a privacy-options entry point, the app provides access to the privacy-options form.

Google's policies and privacy information:
- Google Privacy Policy: https://policies.google.com/privacy
- How Google uses information from sites or apps that use its services: https://policies.google.com/technologies/partner-sites
- Google advertising controls: https://myadcenter.google.com/

## Data sharing

The developer does not sell local DEMO/PAPER records. Google Mobile Ads and UMP process advertising and consent data as described in Google's documentation and applicable policies. No other advertising mediation provider or analytics SDK is included in this Android module.

## Children

The application is not designed specifically for children. Before publication, the developer must complete the Play Console target-audience and Families declarations accurately.

## Security and retention

Local DEMO/PAPER records remain in the application's private storage until the user clears application data or uninstalls the app. No upload keystore or signing secret is stored in the application package.

## Changes

This policy must be updated before any material change to the application's data collection, sharing or advertising behaviour.

## Contact

For privacy questions, use the developer contact address shown on the SkillTrade Google Play listing. The developer must add and maintain a monitored privacy contact before submitting the app for public review.
