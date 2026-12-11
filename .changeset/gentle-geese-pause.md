---
'posthog-js': patch
'posthog-js-lite': patch
'@posthog/core': patch
---

Detect QQ Browser from its `QQBrowser/` and `MQQBrowser/` user agent markers: `$browser` now reports `QQ Browser` instead of `Chrome`.
