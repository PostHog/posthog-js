---
'posthog-js': patch
---

Show a same-origin iframe's current content in replay after a full snapshot when `recordCrossOriginIframes` is on, instead of an earlier copy that lost later content and styles.
