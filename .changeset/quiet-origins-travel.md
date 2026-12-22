---
'@posthog/browser': patch
---

Send at most the page's origin as the referrer on Fetch requests, never its path or query string.
