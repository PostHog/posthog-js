---
'posthog-js': patch
'@posthog/browser-common': patch
'@posthog/browser': patch
'@posthog/core': patch
'posthog-node': patch
'posthog-react-native': patch
'posthog-js-lite': patch
'@posthog/electron': patch
---

Events no longer include properties PostHog does not store, such as `$active_feature_flags` and feature flag payloads.
