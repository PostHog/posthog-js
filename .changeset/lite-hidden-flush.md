---
'posthog-js-lite': patch
---

Send queued events when the page goes hidden, as on unload, so events are not lost when a mobile browser freezes and then discards a backgrounded page without firing `pagehide`. While the page is hidden, `flush()` resolves once the request is handed to the browser, not when it is delivered.
