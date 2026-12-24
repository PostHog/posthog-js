---
'@posthog/browser-common': patch
'posthog-js': patch
---

Keep event properties that reference the same object more than once. Only a real cycle is now replaced with `undefined`.
