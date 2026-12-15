---
'@posthog/mcp': minor
---

feat: add `instrumentFetchHandler(handler, posthog)` to capture MCP analytics for a server served through a fetch handler, such as Effect's `HttpRouter.toWebHandler`, Hono or Cloudflare Workers
