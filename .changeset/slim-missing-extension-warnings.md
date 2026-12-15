---
'posthog-js': patch
---

Warn (with `debug` on) when an option such as `autocapture`, `capture_heatmaps`, `capture_exceptions` or `capture_webmcp` is set but its extension is missing from a slim bundle's `__extensionClasses`
