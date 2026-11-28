---
'posthog-js': patch
---

Session replay no longer writes trigger status on every recorded event, and session ID churn no longer requests a full snapshot for each new session.
