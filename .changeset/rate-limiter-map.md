---
'@posthog/core': patch
---

Keep the exception rate limiter's buckets in a `Map`, so an exception named `__proto__` counts like any other name and never reaches `Object.prototype`.
