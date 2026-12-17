---
'posthog-js': patch
---

Reduce browser SDK bundle size by ~1 KB by deduplicating Meta Conversions API identifier (`$fbc`/`$fbp`) handling.
