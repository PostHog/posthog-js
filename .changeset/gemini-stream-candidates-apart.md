---
'@posthog/ai': patch
---

Capture one message per candidate when streaming Gemini with `candidateCount` above 1, and take `$ai_stop_reason` from the first candidate.
