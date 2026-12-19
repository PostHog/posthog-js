---
'posthog-js': patch
'posthog-js-lite': patch
'@posthog/core': patch
---

Detect Microsoft Edge on iOS and Android from its `EdgiOS/` and `EdgA/` user agent markers: `$browser` now reports `Microsoft Edge` instead of `Mobile Safari` or `Chrome`, so Mobile Safari and Chrome counts drop for that traffic.
