---
'@posthog/react-native-plugin': patch
---

Require posthog-ios 4.5.12 or a later 4.5.x version. This fixes text and SVG icons going blank on screen in iOS 27 apps that use GPU session replay capture (`iOSCaptureMethod: 'gpu'`).
