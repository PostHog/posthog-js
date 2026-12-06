---
'posthog-js': patch
'@posthog/types': patch
---

Call `on_request_error` when a request gets no HTTP response at all (for example when an ad blocker or a network failure stops it), not only for HTTP errors
