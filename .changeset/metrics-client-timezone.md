---
'posthog-js': minor
'@posthog/types': patch
---

Browser metrics carry the browser's IANA timezone as the `client.timezone` resource attribute on every metric (`metrics.network`, including the SDK's own requests, and `posthog.metrics.*`); `metrics.resourceAttributes` can replace it and `metrics.timezone: false` leaves it out.
