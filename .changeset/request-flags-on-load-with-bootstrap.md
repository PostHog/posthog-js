---
'posthog-js': minor
'@posthog/browser-common': minor
---

Request feature flags on page load again when flags are bootstrapped, as before 1.350.0, so PostHog's values replace the bootstrapped ones and all other flags load. Pages that bootstrap flags send one more billable request per page load. Set `advanced_disable_feature_flags_on_first_load` to turn it off.
