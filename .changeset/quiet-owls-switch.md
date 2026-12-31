---
'@posthog/core': patch
---

Stop a replaced tracing headers patch from overwriting the current client's identity headers when another library wraps `fetch` on top of it
