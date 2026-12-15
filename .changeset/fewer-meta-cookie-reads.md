---
'posthog-js': patch
---

Read `document.cookie` less often during `init()` and `capture()` when using `localStorage+cookie` persistence
