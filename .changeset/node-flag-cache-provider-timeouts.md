---
'posthog-node': patch
---

Stop a flag definition cache provider call that never settles from halting flag polling and local evaluation. Malformed cached flag definitions are now reported as errors and keep the loaded definitions, and cached data without cohorts reads them as empty. Cache provider failures are now also logged with `console.warn`, so they show without an `'error'` listener. The provider is called one call at a time: while a call that timed out is still pending, later calls are skipped and count as failed. Shutdown waits for a flag definition load in progress within the shutdown timeout, and skips the provider's `shutdown()` if an earlier call is still pending; no provider call is made after its `shutdown()`.
