---
'posthog-js': patch
---

fix(replay): ship held interaction-less recordings after the page has been visible for 5 seconds, instead of relying on an unload flush that the browser can drop
