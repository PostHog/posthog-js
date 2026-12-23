---
'@posthog/browser': minor
---

Request feature flags on setup when flags are bootstrapped, so PostHog's values replace the bootstrapped ones and all other flags load. Pages that bootstrap flags send one more billable request per page load. Set `featureFlagEvaluation: false` to turn off flag requests.
