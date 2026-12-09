---
'posthog-js': patch
---

Fix session replay dropping the `layer()`, `supports()` and media conditions of a same-origin `@import`, which made layered or print-only stylesheets apply differently in the replay than on the page. An imported sheet that itself imports a cross-origin sheet, or declares `@namespace`, is still recorded without its conditions, so the nested sheet keeps loading in the replay.
