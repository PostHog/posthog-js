---
'@posthog/mcp': patch
---

`posthog.shutdown()` now waits for MCP captures still inside an async `beforeSend`, so `instrumentFastMCP` hosts no longer lose them. This needs posthog-node 5.8.1 or later for `shutdown()`, and 5.39.2 or later for hosts that only call `posthog.flush()`.
