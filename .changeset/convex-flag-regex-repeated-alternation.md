---
'@posthog/convex': patch
---

Local flag evaluation no longer matches regex filters that repeat a group with alternatives, such as `(?:a|a)*b` or `^(?:ab|cd)+$`, because some of them take seconds to match. When a flag's value depends on such a filter, `getFeatureFlag()` and the other local single-flag methods return `undefined`, and `getAllFlags()` leaves the flag out. Use `evaluateFlag()` in an action instead.
