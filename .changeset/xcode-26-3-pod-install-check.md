---
'@posthog/react-native-plugin': patch
'posthog-react-native': patch
---

Require Xcode 26.3 or later for the native plugin with CocoaPods: `pod install` now fails early on older Xcode, and the docs say so
