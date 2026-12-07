---
'@posthog/mcp': patch
---

Stop masking lowercase or uppercase names with a number in them, such as `orders_shipped_within_30_days` or `checkout_latency_seconds_p95`, as random keys in `$mcp_parameters`, `$mcp_response` and `$mcp_intent`. In a single-case value of up to 256 characters whose parts are words, one letter and a number (`p95`), or numbers with a short unit (`30`, `7d`), `_`, `-` and `.` no longer count as symbols. Passphrases whose number is its own word, such as `vortex-17-jigsaw-quartz`, have the same shape and are now captured too. Mixed-case keys, capitalized passphrases and passphrases with digits on their words, such as `vortex17-jigsaw4-quartz8-nymph29`, are masked as before.
