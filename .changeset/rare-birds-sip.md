---
'@posthog/core': patch
'@posthog/browser-common': patch
'posthog-js': patch
'posthog-react-native': patch
---

Stop property, survey, action, and web experiment regex filters with nested repetition, such as `(a+)+`, from stalling event capture. Filters using these patterns no longer match, under both `regex` and `not_regex`, and log a warning.
