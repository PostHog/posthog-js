---
'@posthog/react-native-plugin': minor
---

Set up PostHog at app launch when Info.plist or AndroidManifest has `com.posthog.posthog.PROJECT_TOKEN`, so events native code captures before JS starts, such as iOS App Intents and Android App Functions, are sent. Requires posthog-ios 4.6.x (from 4.6.0) and posthog-android 4.4.x (from 4.4.0)
