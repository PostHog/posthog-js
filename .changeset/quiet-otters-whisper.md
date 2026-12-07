---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
---

Autocapture no longer captures the text, link URL, or most attributes of elements inside a `contenteditable` element, and treats `contenteditable=""` and `contenteditable="plaintext-only"` as editable. To keep full capture for a control inside an editor, set `contenteditable="false"` on it. `data-ph-capture-attribute-*` values are still captured.
