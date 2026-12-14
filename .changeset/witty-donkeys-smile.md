---
'@posthog/core': patch
---

Retry a failed feature flag request after 300ms, doubling for each later retry, instead of waiting the general-purpose 3s delay
