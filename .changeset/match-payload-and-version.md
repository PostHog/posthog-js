---
'posthog-node': patch
---

Fix `getAllFlagsAndPayloads()` returning a locally evaluated payload with a value that came from PostHog, and send `$feature_flag_version` on `$feature_flag_called` events for locally evaluated flags
