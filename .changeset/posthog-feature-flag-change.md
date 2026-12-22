---
'@posthog/react': patch
'posthog-js': patch
---

`PostHogFeature` captures `$feature_view` and `$feature_interaction` for the new flag when its `flag` prop changes. `useFeatureFlagVariantKey` and `useFeatureFlagPayload` no longer return the previous flag's value for one render after `flag` changes.
