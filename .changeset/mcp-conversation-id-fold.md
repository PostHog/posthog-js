---
'@posthog/mcp': patch
---

fix: return the conversation_id inside a single JSON-object tool result instead of as a second content block, which some clients (Gemini) drop
