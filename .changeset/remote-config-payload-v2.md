---
'posthog-js': patch
'@posthog/browser-common': patch
---

Fix `getRemoteConfigPayload` returning undefined for `/flags?v=2` responses, and decode JSON payloads like `getFeatureFlagPayload`.
