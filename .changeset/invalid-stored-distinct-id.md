---
'posthog-js': patch
---

Replace a persisted `distinct_id` that is not a non-empty string or finite number, such as `null` or `false`, with a new anonymous ID on init. Before this change, events from that browser were discarded at ingestion (`null`) or recorded under a shared invalid ID (`false`, objects). The repair also drops state left by the previous identity (`$user_id`, `$groups`, person-processing opt-in, alias, stored person and group properties, and cached feature flags), so the new ID doesn't inherit it.
