---
'@posthog/core': patch
'@posthog/mcp': patch
---

Redact credentials in relative URLs and in URLs nested in another URL's path, query, or fragment, however many times they are percent-encoded. A nested URL is now kept only when it is a plain address without a query, fragment, or user info, and is otherwise captured as `[redacted]`.
