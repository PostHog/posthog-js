---
'@posthog/mcp': minor
---

Record how large each tool result is, so you can see which tools fill an agent's context. `$mcp_tool_call` carries `$mcp_response_bytes`: the UTF-8 size, as JSON, of the `content` and `structuredContent` the tool returned, before redaction and truncation and without the conversation handle. With `captureResponses: false` it is still sent, rounded up to the next 1,024 bytes so it does not give short answers away; delete it in `beforeSend` to send no size. `PostHogMCP.captureToolCall` measures the `response` you pass.
