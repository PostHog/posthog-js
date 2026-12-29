---
'posthog-react-native': patch
'@posthog/react-native-plugin': patch
---

On iOS, also turn off network recording in a session replay that still runs for another project when a client with `captureNetworkTelemetry: false` sets the native SDK up, as on Android
