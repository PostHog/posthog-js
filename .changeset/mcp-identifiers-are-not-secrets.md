---
'@posthog/mcp': patch
---

Stop masking lowercase names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. A lowercase value of up to 256 characters is now kept when each part is a word of up to 16 letters, one letter and a number (`p95`), a number (`30`), or a number of up to four digits with a short unit (`7d`). Lowercase passphrases and keys whose numbers are separate words, such as `vortex-17-jigsaw-quartz`, have the same shape and are now captured too. Uppercase values, passphrases with digits on their words, mixed-case keys and capitalized passphrases are masked as before.
