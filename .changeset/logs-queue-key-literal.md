---
'posthog-js': patch
'@posthog/core': patch
'@posthog/browser-common': patch
---

Stop bundling the unused persisted-property key list in the browser SDK, making it about 0.4 KB gzipped smaller
