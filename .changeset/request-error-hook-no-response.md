---
'posthog-js': minor
'@posthog/types': minor
---

Call `on_request_error` with `statusCode: 0` when a request gets no HTTP response at all (for example when an ad blocker or a network failure stops it), once per failed attempt
