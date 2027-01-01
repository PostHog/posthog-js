---
'posthog-js': patch
'@posthog/browser-common': patch
---

Discard pending queued/retrying events, logs, and buffered recordings on `opt_out_capturing()` (use `{ send_instantly: true }` before opting out to send a final event)
