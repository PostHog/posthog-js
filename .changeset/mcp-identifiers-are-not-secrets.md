---
'@posthog/mcp': patch
---

Stop masking lowercase or uppercase names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. A single-case value of up to 256 characters is now kept when each part is a word, one letter and a number (`p95`), or a number with a short unit (`30`, `7d`). Single-case passphrases whose number is a separate word, such as `vortex-17-jigsaw-quartz`, have the same shape and are now captured too. Passphrases with digits on their words, mixed-case keys and capitalized passphrases are masked as before.
