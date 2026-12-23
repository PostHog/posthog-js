---
'posthog-react-native': minor
---

Send `$device_id` in every feature flag request. Before, requests carried it only after the app had called `getDeviceId()`, so flags that bucket by device skipped conditions with a partial rollout or a variant split. Those conditions are now evaluated, so such a flag can turn on, turn off or give another variant, and running experiments on it start to enroll React Native users.
