---
'@posthog/next': major
---

Enforce server-side opt-out with `consent?: ConsentConfig`, ignore global singleton mutators (`register`, `shutdown`, `optOut`, etc.) on request-scoped clients, fix `withContext` proxy nesting, deduplicate `clientCache` initialization, and sanitize tracing headers
