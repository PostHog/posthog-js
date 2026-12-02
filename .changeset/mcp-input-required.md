---
'@posthog/mcp': minor
---

Record an `input_required` round as `$mcp_input_required` instead of a `$mcp_tool_call`, with what the tool asked and what the user chose, and add `PostHogMCP.captureInputRequired()` for custom dispatchers.
