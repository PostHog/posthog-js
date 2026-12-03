---
'posthog-js': patch
'@posthog/browser-common': patch
---

Record DOM nested up to 100 levels deep in session replay when event compression is on, instead of cutting it at 50. An event sent uncompressed is still cut at 50 levels so capture can parse it.

Mask text inside the shadow DOM of an element marked for text masking, including when that element has no other children or is added after recording starts. Mask the document of a same-origin iframe marked for text masking.
