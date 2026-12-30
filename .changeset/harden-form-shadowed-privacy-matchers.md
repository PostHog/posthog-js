---
'posthog-js': patch
'@posthog/browser': patch
---

Session replay privacy matchers now use native `Element.prototype` accessors so form controls named `classList`, `closest`, or `matches` cannot bypass blocking or text masking
