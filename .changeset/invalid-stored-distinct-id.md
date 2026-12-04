---
'posthog-js': patch
---

Replace an invalid or placeholder persisted `distinct_id` (such as `null`, `false`, `'undefined'` or `'null'`) with a new anonymous ID on init, without carrying over the previous identity's state.
