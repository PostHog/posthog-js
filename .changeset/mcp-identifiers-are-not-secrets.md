---
'@posthog/mcp': patch
---

Stop masking names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. `_`, `-` and `.` no longer count as symbols when every part between them is a word or a number. A value with that shape is no longer masked unless it mixes upper case, lower case and digits, so passphrases in a single case and a few random keys split by separators, such as `6xip-ieal-pd96-ur85-kah0`, are now captured too.
