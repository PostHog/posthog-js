---
'posthog-js': minor
'@posthog/types': patch
---

Heatmaps now respect the project's heatmap capture URL allowlist. When the allowlist is enforced, heatmap data is only captured on URLs that match it.
