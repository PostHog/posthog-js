---
'@posthog/core': patch
---

- `identify()` with an empty or whitespace-only distinct ID logs a warning and does nothing
- Keep a registered `$cookieless_mode`, `$ignore_sent_at` or `$product_tour_id` on minimal `$feature_flag_called` events
- Log only the type of an error a `before_send` function throws, not the error
- Add the protected `generateEventUuid()`, which an SDK can override to choose how event uuids are made
