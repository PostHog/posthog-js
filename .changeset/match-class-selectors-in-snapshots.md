---
'posthog-js': patch
'@posthog/browser': patch
---

Session replay full snapshots now apply a `blockClass` or `maskTextClass` that holds a selector, such as `private, .other`
