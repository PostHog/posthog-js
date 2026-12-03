---
'@posthog/mcp': minor
'@posthog/core': patch
---

Mask vendor keys, random keys, secrets in JSON text and secrets in object keys, and keep only `method`, `params.name` and `params.arguments` in a tool call's `$mcp_parameters`
