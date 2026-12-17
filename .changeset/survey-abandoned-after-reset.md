---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
---

`posthog.reset()` now also clears which surveys were abandoned, so the next person on the same browser sends `survey abandoned` when they leave a survey half answered, even if the previous person already abandoned it.
