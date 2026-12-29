---
'posthog-react-native': patch
'@posthog/react-native-plugin': patch
---

On iOS, also turn off network recording in a session replay that already runs for another project in the same app when `captureNetworkTelemetry` is `false`, as on Android
