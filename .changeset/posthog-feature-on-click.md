---
'@posthog/react': patch
'posthog-js': patch
---

`PostHogFeature` captures `$feature_interaction` when you pass it an `onClick`. Your handler used to replace the one that tracks the click, so the interaction was never captured. Both now run.
