---
'posthog-js': patch
---

Replace a persisted `distinct_id` that is not a non-empty string or finite number, such as `null` or `false`, with a new anonymous ID on init. Before this change, events from that browser were discarded at ingestion (`null`) or recorded under a shared invalid ID (`false`, objects).
