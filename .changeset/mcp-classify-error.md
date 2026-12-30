---
'@posthog/mcp': minor
---

Add `classifyError` to `instrument()` and `errorExpected` to `captureToolCall()`, so a server can mark errors it returns by design.

An explicit `errorType` is now redacted like other free text, and a blank one counts as no type.
