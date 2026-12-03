---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
---

Mask configured personal-data URL query parameters even when their keys are percent-encoded or `+`-encoded.
