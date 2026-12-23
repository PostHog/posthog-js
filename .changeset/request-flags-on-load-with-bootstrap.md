---
'posthog-js': minor
'@posthog/browser': minor
'@posthog/browser-common': minor
---

Pages that bootstrap feature flags request flags on load again, so PostHog's values replace the bootstrapped ones and flags that were not bootstrapped are loaded. Since posthog-js 1.350.0 they waited for a later request, such as the one that `identify()` sends. If the request fails, the page uses the last response it stored, or keeps the bootstrapped flags when there is none.

For these pages this is one more billable flag request per page load, as before 1.350.0, and a flag's value can change shortly after the page loads. To keep the bootstrapped flags without the request, set `advanced_disable_feature_flags_on_first_load` in posthog-js, or `featureFlagEvaluation: false` in `@posthog/browser`, which turns off every flag request.
