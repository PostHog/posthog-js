---
'posthog-node': patch
'@posthog/core': patch
---

Send queued events, logs, metrics and spans for up to 5 seconds when a Node.js process exits on its own without calling `shutdown()`
