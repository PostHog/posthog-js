---
'posthog-js': minor
'@posthog/browser-common': patch
'@posthog/types': patch
---

Heatmaps now respect the project's heatmap capture URL allowlist. When the allowlist is enforced, heatmaps skip URLs that don't match it once remote config has loaded.
