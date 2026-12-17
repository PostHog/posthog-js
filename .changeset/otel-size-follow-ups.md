---
'@posthog/ai': patch
---

OpenTelemetry requests stay under PostHog's size limit when span names, error messages or links need escaping, and queued spans are counted at their full size.
