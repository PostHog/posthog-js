---
'posthog-node': patch
---

Local evaluation of config version 2 flags reads dates without a UTC offset and relative dates in the project's timezone, which the flag definitions name in `timezone`. When the definitions name no timezone that the runtime knows, a rule with such a date falls back to the server.
