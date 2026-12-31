---
'@posthog/mcp': minor
---

Add `classifyError` to `instrument()` and `errorExpected` to `captureToolCall()`, so a server can mark errors it returns by design.

An explicit `errorType` now has personal data redacted, and random-looking keys too when it is more than one word. A blank one counts as no type.
