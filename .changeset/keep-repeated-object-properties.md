---
'@posthog/browser-common': patch
'posthog-js': patch
---

Keep event properties that reference the same object more than once while still stripping circular references.
