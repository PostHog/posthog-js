---
'@posthog/core': minor
'posthog-node': patch
---

Keep the exception rate limiter's buckets in a `Map`, so an exception named `__proto__` counts like any other name and never reaches `Object.prototype`. A new `maxBuckets` option caps the keys with a bucket of their own, and posthog-node uses it, so exception names that come from requests can't grow memory: exceptions past the first 1000 types, or with a type longer than 200 characters, share one bucket.
