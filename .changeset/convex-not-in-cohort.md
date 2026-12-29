---
'@posthog/convex': patch
---

Local flag evaluation now applies the "not in" operator of a cohort condition. It was evaluated as "in" before.
