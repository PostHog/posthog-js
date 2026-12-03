---
'@posthog/core': patch
---

- `identify()` with a whitespace-only distinct ID logs a warning and does nothing, instead of saving it as the distinct ID; `identify('')` still sends `$set` for the current user
- Keep a registered `$cookieless_mode`, `$ignore_sent_at` or `$product_tour_id` on minimal `$feature_flag_called` events
- Log only the type of an error a `before_send` function throws, not the error
- Add the protected `generateEventUuid()`, which an SDK can override to choose how event uuids are made
- `identify()` and `setPersonProperties()` no longer throw for person properties that can't be serialized, such as a `BigInt`; they skip the duplicate check instead
- The capture v1 sender stops its compression deadline timer when the send is aborted, such as by `shutdown()`, and stamps `PostHog-Request-Timestamp` after compressing the body
