---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
---

Autocapture no longer captures the text, link URL, or most attributes of elements inside a `contenteditable` element, including parts of it marked `contenteditable="false"`. `contenteditable=""` and `contenteditable="plaintext-only"` count as editable. `data-ph-capture-attribute-*` values are still captured.
