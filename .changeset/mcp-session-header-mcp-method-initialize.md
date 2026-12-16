---
'@posthog/mcp': patch
---

`withMcpSessionHeader` now mints the session token for a 2025-era `initialize` that carries an `mcp-method: initialize` header, as `mcp-remote` and other newer client libraries send. Before, those clients showed up as "Other" with a new session on every request.
