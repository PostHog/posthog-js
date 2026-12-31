---
'@posthog/browser': minor
---

Pages that bootstrap feature flags request flags on setup, also while consent is pending or denied, as other pages do. This is one more billable request, and its response can change values and removes flags that exist only in the bootstrap; `featureFlagEvaluation: false` turns off all flag requests.
