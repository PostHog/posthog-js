---
'@posthog/openfeature-node-provider': patch
---

Stop printing the error when `initialize()` can't preload flags, since an error from a flag definition cache provider can carry its credentials. The warning now points to the client's `error` event for the details.
