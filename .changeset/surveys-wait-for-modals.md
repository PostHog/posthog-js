---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
---

Popover surveys now wait for an open modal dialog to close instead of appearing over it, where they couldn't be used.
