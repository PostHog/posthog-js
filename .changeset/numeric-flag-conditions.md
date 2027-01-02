---
'@posthog/core': patch
'posthog-node': patch
'@posthog/convex': patch
---

Local evaluation of `gt`, `gte`, `lt` and `lte` feature flag filters no longer matches a property that is not a number, such as `unknown`.
