---
'@posthog/mcp': minor
---

feat: mirror `conversation_id` into `structuredContent` on per-request high-level `McpServer` instances, and declare `_mcp_instructions` on MCP SDK v2 output schemas. While you roll this out, a client that listed tools against a server on the previous version may reject results that now carry `_mcp_instructions` until it lists tools again.
