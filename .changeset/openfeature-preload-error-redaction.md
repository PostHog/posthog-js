---
'@posthog/openfeature-node-provider': patch
---

Stop printing the full error when `initialize()` can't preload flags; only posthog-node's own configuration errors keep their message, so an error from a flag definition cache provider can't put its credentials in the logs.
