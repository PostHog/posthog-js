---
'posthog-node': patch
---

Local evaluation no longer polls more often than featureFlagsPollingInterval after a 401, 403 or 429 when that interval is above 60 seconds
