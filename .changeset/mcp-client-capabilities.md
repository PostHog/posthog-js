---
'@posthog/mcp': minor
---

Record the capabilities a request declares in `_meta` (`io.modelcontextprotocol/clientCapabilities`, MCP revision 2026-07-28) as `$mcp_client_capabilities` on every MCP event of that request, and accept `requestMeta` on every `PostHogMCP` capture method.
