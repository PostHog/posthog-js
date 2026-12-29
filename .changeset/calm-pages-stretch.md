---
'posthog-js': patch
---

Fix scroll depth tracking causing "ResizeObserver loop completed with undelivered notifications" errors on pages where another script changes the page height.
