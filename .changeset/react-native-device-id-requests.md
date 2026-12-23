---
'posthog-react-native': patch
---

Send `$device_id` in every feature flag request. Before, requests carried it only after the app had called `getDeviceId()`, so flags that bucket by device skipped conditions with a partial rollout or a variant split.
