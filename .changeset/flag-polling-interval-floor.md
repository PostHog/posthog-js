---
'posthog-node': minor
---

`featureFlagsPollingInterval` now has a 5 second minimum: a lower or negative value is raised to it, with a warning. Set it to 0 or null to turn off automatic polling.
