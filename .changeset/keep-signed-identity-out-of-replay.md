---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
---

Keep the signed identity and Conversations widget requests out of session recordings, including behind a reverse proxy path or a `rewriteRequestPath` hook. Clear the widget's ticket list when the identity changes, and drop Conversations responses that arrive for the previous identity.
