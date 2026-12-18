---
'posthog-js': patch
'@posthog/browser-common': patch
---

Redact session replay network bodies that contain a credential keyword in any letter case, such as `accessToken`, `apiKey` or `Password`. The default scrubber matched only lowercase keywords.
