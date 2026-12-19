---
'@posthog/browser': patch
---

Align session recording rotation in `@posthog/browser` with v1: detect idle-on-wake before rotating, eliminate re-entrant restarts, separate epoch teardown from full stop, and use a typed flush-hold state machine
