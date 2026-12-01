---
'@posthog/core': patch
---

Take the capture v1 sender's token as `projectToken`, and keep reading the deprecated `apiKey` from SDK builds that still pass it
