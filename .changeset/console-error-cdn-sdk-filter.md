---
'posthog-js': patch
---

Capture `console.error` calls with a non-Error value when posthog-js is served from the PostHog CDN. The console wrapper builds their stack itself, so it ends in SDK frames, and the filter for exceptions thrown by the SDK dropped them. Other exceptions whose stack ends in the SDK are still dropped.
