---
'@posthog/core': patch
---

Add a protected `getFlagsRequestDeviceId()` hook that lets an SDK supply the device ID sent in feature flag requests.
