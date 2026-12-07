---
'posthog-node': patch
'@posthog/core': patch
---

Parse stack frames after a multiline error message, so a line of the message, such as request input, is never read as a frame.
