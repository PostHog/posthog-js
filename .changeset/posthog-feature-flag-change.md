---
'@posthog/react': patch
'posthog-js': patch
---

`PostHogFeature` captures `$feature_view` and `$feature_interaction` for the new flag when its `flag` prop changes. `useFeatureFlagEnabled`, `useFeatureFlagVariantKey`, `useFeatureFlagPayload` and `useFeatureFlagResult` no longer return the previous flag's value for one render after `flag` or the client changes.
