---
'posthog-react-native': patch
---

On Android, session replay now sends only the local `captureNetworkTelemetry` option to the native SDK, which applies the project's network timing setting from its own remote config. iOS is unchanged.
