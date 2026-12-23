---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
---

Stop surveys from requesting `/api/surveys/` every second while it fails and no surveys are cached. Requests now wait 5 seconds, doubling up to 5 minutes.
