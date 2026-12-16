---
'posthog-node': patch
---

Stop a flag definition cache provider call that never settles from halting flag polling and local evaluation. Malformed cached flag definitions are now reported as errors and keep the loaded definitions, and cached data without cohorts reads them as empty.
