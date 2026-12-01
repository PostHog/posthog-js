---
'@posthog/core': patch
'posthog-node': patch
'@posthog/convex': patch
---

Local flag evaluation leaves regex filters with nested repetition, such as `(a+)+`, or with more repetition than the flags service compiles, such as `\w{210}`, to the flags service instead of matching them locally.
