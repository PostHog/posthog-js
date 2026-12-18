---
'posthog-js-lite': patch
---

Send queued events when the page goes hidden, as on unload, so events are not lost when a mobile browser freezes and then discards a backgrounded page without firing `pagehide`
