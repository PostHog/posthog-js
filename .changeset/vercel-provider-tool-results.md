---
'@posthog/ai': patch
---

Record provider-executed tool results (such as web search and image generation) as `tool-result` items in Vercel AI SDK output, redacting base64 media and bounding size by default. Streamed output keeps reasoning, text, tool calls and tool results in the order they started.
