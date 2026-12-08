---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
---

Stop autocapture from capturing card numbers grouped by spaces in element text, attribute values and copied text. Autocapture now leaves out element text and attribute values longer than 100,000 characters.
