---
'@posthog/mcp': patch
---

An `isError` tool result whose text starts with an error name, such as `TypeError: ...`, is now reported with type `Error` and its full text, the same as when error-message capture is off. Error-tracking groups for these failures may change after upgrading.
