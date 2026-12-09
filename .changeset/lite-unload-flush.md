---
'posthog-js-lite': patch
---

Send queued events when the page unloads (navigation, reload or tab close), so batched events captured just before leaving are no longer lost
