---
'posthog-js': patch
'@posthog/browser-common': patch
---

Cache static environment properties (timezone and user-agent/device detection) across event captures to reduce per-capture CPU overhead.
