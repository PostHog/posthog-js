---
'posthog-js': patch
---

Keep the stored device ID when `bootstrap` or `identity_distinct_id` starts the SDK with an identified user. Before, `$device_id` changed on every page load, and so could the value of feature flags that bucket by device.
