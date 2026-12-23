---
'@posthog/core': patch
'posthog-node': patch
---

Local flag evaluation no longer matches regex filters that repeat a group with alternatives, such as `(?:a|a)*b` or `^(?:ab|cd)+$`, because some of them block the event loop for seconds. A flag whose value depends on such a filter falls back to a remote request, or has no value with `onlyEvaluateLocally`.
