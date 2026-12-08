---
'posthog-js': patch
'@posthog/browser-common': patch
'@posthog/rrweb': patch
---

Fix stale cross-origin iframe content in session replay after a full snapshot; the page and the iframe both need this SDK version. In standalone @posthog/rrweb, events relayed from cross-origin iframes no longer count toward checkoutEveryNth.
