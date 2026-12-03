---
'@posthog/core': patch
'@posthog/next': patch
---

Treat empty or unrecognized consent cookie values as pending in `isOptedOut`, deferring to `opt_out_capturing_by_default` to match the browser SDK's `ConsentManager`.
