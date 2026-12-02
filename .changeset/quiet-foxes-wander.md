---
'@posthog/browser': patch
---

Send `$feature_flag_called` when a session replay linked flag is evaluated, so the flag's Usage tab counts replay reads. The read goes through the feature flags product, so it is deduped per flag value and sends nothing when `cacheTtlMs` is set and the flags cache is stale. `@posthog/browser` has no SDK-wide switch for flag-called events, so this read reports like a default app read.
