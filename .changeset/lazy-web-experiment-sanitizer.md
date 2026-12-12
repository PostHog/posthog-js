---
'posthog-js': patch
---

Lazy-load the web experiment HTML sanitizer to shrink the core bundle; builds that can't load extension scripts must use a `.full` build or import `posthog-js/dist/web-experiments` to keep HTML transforms.
