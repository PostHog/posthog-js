---
'posthog-js': patch
'@posthog/browser-common': patch
---

Stop capturing web vitals when `set_config` disables `capture_performance`, and start them when it enables it.
