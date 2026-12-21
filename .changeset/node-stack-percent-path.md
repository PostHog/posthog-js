---
'@posthog/core': patch
'posthog-node': patch
---

Exceptions thrown from a file whose path contains a literal % sign keep their stack trace
