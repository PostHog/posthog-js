---
'@posthog/ai': patch
---

`PostHogADKPlugin` now sends `$ai_time_to_first_token` on `$ai_generation` events for streamed model calls, timed from the request to the first streamed text, thought, function call or media. This matches the other integrations. Calls that don't stream are unchanged.
