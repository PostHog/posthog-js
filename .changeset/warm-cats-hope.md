---
'posthog-js': patch
---

Fix a cross-origin iframe replaying stale content after each full snapshot of the parent page when `recordCrossOriginIframes` is on; the iframe now sends a fresh snapshot (needs this version in both the page and the iframe).
