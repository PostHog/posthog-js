---
'@posthog/ai': patch
---

Fix streaming cost calculation for Vercel AI SDK calls by sending the provider's original usage in `$ai_usage`
