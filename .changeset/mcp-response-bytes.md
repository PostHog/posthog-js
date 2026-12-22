---
'@posthog/mcp': minor
---

Record how large each tool result is, so you can see which tools fill an agent's context. `$mcp_tool_call` carries `$mcp_response_bytes`: the UTF-8 size, as JSON, of the `content` and `structuredContent` the tool returned, before redaction and truncation and without the conversation handle. It is a number only, so it is sent with `captureResponses: false` too; delete it in `beforeSend` to leave it out. `PostHogMCP.captureToolCall` measures the `response` you pass.
