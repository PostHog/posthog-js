---
'@posthog/core': patch
'posthog-node': patch
'posthog-react-native': patch
'posthog-js-lite': patch
---

Fix a throwing `posthog.on()` listener interrupting SDK calls such as `capture()` and skipping the remaining listeners
