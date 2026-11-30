---
'@posthog/react-native-plugin': minor
---

Add `PosthogReactNativePlugin.addBeforeSend` in Swift and Kotlin to filter or edit events the native SDKs send, such as crash reports from the previous launch, which the JS `before_send` never sees
