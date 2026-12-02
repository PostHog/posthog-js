---
'@posthog/core': patch
'posthog-node': patch
---

Send a capture v1 request body uncompressed when compressing it takes longer than the request timeout, instead of waiting on the compressor
