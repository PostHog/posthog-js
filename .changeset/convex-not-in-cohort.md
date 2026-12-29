---
'@posthog/convex': patch
---

Local flag evaluation now applies the "not in" operator of a cohort condition. It was evaluated as "in" before. `negation` on a flag's own cohort conditions is now ignored, as in PostHog's `/flags` service. It still applies inside cohorts.
