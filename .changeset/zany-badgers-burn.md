---
'@posthog/ai': patch
---

Keep OpenTelemetry exports to PostHog at 100 AI spans per request, so large flushes are no longer rejected.
