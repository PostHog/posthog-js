---
'@posthog/core': patch
'posthog-node': patch
---

Hash local evaluation rollout and variant buckets with Node's synchronous `node:crypto` SHA-1 when `process.getBuiltinModule` is available, falling back to WebCrypto otherwise. Digests are unchanged; local evaluation of many flags is faster.
