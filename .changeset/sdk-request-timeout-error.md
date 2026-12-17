---
'posthog-js': patch
'@posthog/browser-common': patch
---

The SDK's own request timeouts now fail with a `TimeoutError`, like a fetch aborted by `AbortSignal.timeout()`, rather than an `AbortError`, so `on_request_error` and logs can tell them apart from requests the page aborted. Feature flag requests still retry a timeout.
