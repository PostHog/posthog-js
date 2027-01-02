---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
'@posthog/types': patch
---

Stop copy and cut autocapture (`capture_copied_text`) from sending the selected text when the selection includes an element matching `css_selector_ignorelist`.
