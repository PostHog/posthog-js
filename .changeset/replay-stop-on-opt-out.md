---
'posthog-js': patch
---

Session replay stops recording when capturing is opted out, sends what it recorded before the opt-out like other events, and starts a new recording on opt in
