---
'@posthog/core': patch
---

Avoid `Array.prototype.includes` in `isDistinctIdStringLike` so it works in browsers without it, such as IE11.
