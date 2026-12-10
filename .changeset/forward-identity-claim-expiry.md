---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
'@posthog/types': patch
---

Forward the `expires_at` of signed identity claims to conversations, so the server can verify claims that it signs with an expiry.
