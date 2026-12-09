---
'@posthog/mcp': patch
---

`instrument()` now logs a warning when a high-level `McpServer` comes from an MCP SDK release with known security advisories (`@modelcontextprotocol/sdk` before 1.32.0 or `@modelcontextprotocol/server` before 2.3.0). Instrumentation still proceeds, and the supported peer versions are unchanged.
