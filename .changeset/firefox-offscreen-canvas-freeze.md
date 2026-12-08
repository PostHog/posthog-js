---
'posthog-js': patch
---

Fix a Firefox page freeze of about 10 seconds when session replay records canvases (`recordCanvas`) and the page hands a canvas to a Web Worker after recording has started; in Firefox those canvases are no longer recorded
