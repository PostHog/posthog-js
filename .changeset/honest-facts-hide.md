---
'@posthog/react-native-plugin': patch
---

On Android, follow the last launch's `captureNetworkTelemetry` setting until `posthog-react-native` sets the plugin up, so after a launch that turned native network recording off, a launch that stays on native screens records no network requests
