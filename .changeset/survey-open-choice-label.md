---
'@posthog/browser-common': patch
'posthog-js': patch
'posthog-react-native': patch
---

Show a survey's open choice label as written, so existing open choices lose the colon that was always added ("Other:" now shows as "Other"); to keep it, add the colon to the choice text.
