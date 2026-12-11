---
'posthog-js': patch
'posthog-js-lite': patch
'@posthog/core': patch
---

Detect QQ Browser from its `QQBrowser/` and `MQQBrowser/` user agent markers: `$browser` now reports `QQ Browser` instead of `Chrome` (or `Mobile Safari` on iOS), so Chrome counts drop for that traffic.
