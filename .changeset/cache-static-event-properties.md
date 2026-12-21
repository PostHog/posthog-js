---
'posthog-js': patch
'@posthog/browser-common': patch
---

Cache static environment properties (timezone, user-agent/device detection, and bot detection) across event captures to reduce per-capture CPU overhead.
