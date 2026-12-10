---
'@posthog/react-native-plugin': minor
---

Set up PostHog at app launch when Info.plist or AndroidManifest has `com.posthog.posthog.PROJECT_TOKEN`, so events native code captures before JS starts, such as iOS App Intents and Android App Functions, are sent
