---
'posthog-js': patch
---

Separate session rotation epoch teardown from full recorder stop to avoid redundant listener teardown and re-registration on rotation
