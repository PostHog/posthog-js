---
'@posthog/core': patch
'@posthog/browser-common': patch
'@posthog/browser': patch
'posthog-js': patch
'posthog-react-native': patch
---

fix: treat `Object.prototype` keys such as `constructor` as unknown property filter operators
