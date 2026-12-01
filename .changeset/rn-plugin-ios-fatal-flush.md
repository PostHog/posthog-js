---
'@posthog/react-native-plugin': patch
---

Wait on iOS for a fatal JS exception's request before React Native aborts the app, so the next launch doesn't send the exception again. Requires `posthog-ios` 4.2.2 or a later 4.2.x version, and `posthog-android` 4.2.3 or a later 4.2.x version.
