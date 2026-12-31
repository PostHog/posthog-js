---
'posthog-js': patch
---

Keep the same `$device_id` on every page load when `bootstrap` or `identity_distinct_id` starts the SDK with an identified user, so flags that bucket by device stop changing value.
