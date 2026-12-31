---
'posthog-js': patch
---

Fix a session replay memory leak when a same-origin iframe rewrites its document with `document.open()`.
