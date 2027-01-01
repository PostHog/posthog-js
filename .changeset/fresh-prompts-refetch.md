---
'@posthog/ai': patch
---

Fix `Prompts.get()` with `cacheTtlSeconds: 0` returning a stale prompt for up to an hour after one failed fetch
