---
'posthog-js': patch
---

Fix session replay dropping the `layer()`, `supports()` and media conditions of a same-origin `@import`, which made layered or print-only stylesheets apply differently in the replay than on the page.
