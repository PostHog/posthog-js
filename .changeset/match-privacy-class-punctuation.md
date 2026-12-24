---
'posthog-js': patch
'@posthog/browser': patch
---

Session replay blocks and masks content inside a parent whose `blockClass` or `maskTextClass` contains punctuation, such as `sm:private`
