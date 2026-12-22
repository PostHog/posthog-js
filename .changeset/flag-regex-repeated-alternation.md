---
'@posthog/core': patch
'posthog-node': patch
'@posthog/convex': patch
---

Local flag evaluation leaves regex filters that repeat a group with alternatives, such as `(?:a|a)*b`, to the flags service instead of matching them locally, where they could block the event loop.
