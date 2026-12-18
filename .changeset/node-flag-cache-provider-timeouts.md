---
'posthog-node': patch
---

Stop a flag definition cache provider call that never settles from halting flag polling and local evaluation. Malformed cached flag definitions are now reported as errors and keep the loaded definitions, cached data without cohorts reads them as empty, and a `flags_v2` that isn't a list, such as `null`, counts as omitted. Cache provider failures are now also logged with `console.warn`, so they show without an `'error'` listener. The provider is called one call at a time: while a call that timed out is still pending, later calls are skipped and count as failed. Shutdown waits for a flag definition load in progress within the shutdown timeout, and doesn't wait for an earlier call that timed out: the provider's `shutdown()` then runs once that call settles, so its cleanup still happens without overlapping the call. `shutdown()` runs at most once, and no provider call is made after it.
