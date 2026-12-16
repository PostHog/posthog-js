---
'posthog-js': patch
'@posthog/browser-common': patch
---

Detect `$search_engine` from the referrer host only, so a referrer whose path or query mentions a search engine (such as `https://github.com/google/zx`) is no longer counted as a search referral.
