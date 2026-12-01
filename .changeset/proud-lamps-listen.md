---
'posthog-js': patch
'@posthog/browser-common': patch
'@posthog/browser': patch
---

Stop a stale feature flag cache from reloading flags in a loop when `onFeatureFlags` callbacks read flags and the flags response leaves the cache stale
