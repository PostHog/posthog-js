---
'posthog-js': patch
---

Session replay no longer writes trigger status to session storage on every recorded event, only when the status changes.
