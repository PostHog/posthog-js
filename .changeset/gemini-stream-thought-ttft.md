---
'@posthog/ai': patch
---

Fix Gemini `generateContentStream` time to first token ignoring streamed thought parts, so `$ai_time_to_first_token` no longer includes the whole thinking phase when `includeThoughts` is on.
