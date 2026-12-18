---
'@posthog/react-native-plugin': patch
---

Require posthog-ios 4.6.0 or a later 4.6.x version, which fixes text and SVG icons going blank on screen with GPU session replay capture (`iOSCaptureMethod: 'gpu'`) on iOS 27. If your app target also adds `posthog-ios` as a Swift package pinned to 4.2.x, change that requirement to `from: "4.6.0"` and resolve packages again.
