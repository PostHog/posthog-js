---
'@posthog/browser': patch
---

Send at most the page's origin as the referrer on Fetch requests, never its path or query string. Some sandboxed and `srcdoc` iframes may send the origin even under a `no-referrer` policy.
