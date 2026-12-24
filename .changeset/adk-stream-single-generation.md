---
'@posthog/ai': patch
---

Capture each streamed Google ADK model call as one `$ai_generation` with its full output and final token counts, and stop reporting truncated or filtered answers that have content as errors
