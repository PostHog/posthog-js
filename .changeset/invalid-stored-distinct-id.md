---
'posthog-js': patch
---

Replace a persisted `distinct_id` that is not a non-empty string or number, such as `null` or `false`, with a new anonymous ID on init. Before this change, every event from that browser went out without a valid distinct ID and was discarded at ingestion.
