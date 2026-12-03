---
'@posthog/core': patch
---

Fix `getAllFeatureFlags()` on `PostHogCore` listing a flag set only with `overrideFeatureFlag()` without its `key`
