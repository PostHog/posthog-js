---
'posthog-js': patch
---

`register_for_session` writes its tracked key list to session storage only when a new key is registered, so session replay no longer writes to storage on every recorded event.
