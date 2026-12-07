---
'posthog-js': patch
'@posthog/browser-common': patch
---

Fix stale cross-origin iframe content in session replay after a full snapshot; the page and the iframe both need this SDK version.
