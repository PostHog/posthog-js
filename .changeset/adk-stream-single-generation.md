---
'@posthog/ai': patch
---

Capture each streamed Google ADK model call as one `$ai_generation` with its full output, and stop reporting truncated answers as errors
