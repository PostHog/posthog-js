---
'@posthog/mcp': patch
---

Stop masking names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. `_`, `-` and `.` no longer count as symbols when every part between them is a word or a number. Random keys split by separators, mixed-case keys and capitalized passphrases are still masked.
