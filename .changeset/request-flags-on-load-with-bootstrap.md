---
'posthog-js': minor
'@posthog/browser-common': minor
---

Pages that bootstrap feature flags, or call `updateFlags()` during start-up, request flags on load again, also while consent is pending or denied, as other pages do. This is one more billable request, and its response can change values and removes flags that exist only in the bootstrap; `advanced_disable_feature_flags_on_first_load` turns it off.
