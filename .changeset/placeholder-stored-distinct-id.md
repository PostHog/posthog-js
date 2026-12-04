---
'posthog-js': patch
---

Replace a persisted `distinct_id` that `identify()` would reject, such as `'undefined'`, `'null'` or `'distinct_id'`, with a new anonymous ID on init. The cookieless sentinel is kept only while in cookieless mode. Ingestion refuses to merge these IDs, so every affected browser was sharing one person.
