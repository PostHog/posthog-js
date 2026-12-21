---
'posthog-js': patch
---

perf: arm one self-rescheduling session idle timer instead of resetting it on every event

fix: clear session-registered properties when the idle timer ends the session
