---
'posthog-js': minor
'@posthog/types': minor
---

Add `posthog.flush()` to the browser SDK, which sends queued events right away instead of waiting for the next flush interval and resolves once the send attempt is over.
