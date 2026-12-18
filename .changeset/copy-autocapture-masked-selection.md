---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
---

Stop copy and cut autocapture (`capture_copied_text`) from sending the selected text when the selection includes a `ph-no-capture` or `ph-sensitive` element.
