---
'@posthog/browser-common': patch
'posthog-js': patch
---

fix: a listener that throws on an emitted event such as `eventCaptured` no longer stops `capture()`, so the event is still sent
