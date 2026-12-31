---
'@posthog/browser': patch
---

Retry failed analytics requests on HTTP 404 and 429 with 1s–30s exponential backoff and jitter.
