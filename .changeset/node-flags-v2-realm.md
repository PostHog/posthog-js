---
'posthog-node': patch
---

Local evaluation no longer returns `false` for every config version 2 flag where `fetch` runs outside the SDK's JavaScript context, as in the edge sandbox of `next dev` and `next start`, or in Jest.
