---
'@posthog/core': minor
'@posthog/browser-common': patch
---

Move the reader of the `/flags?v=4` response from `@posthog/browser-common` to `@posthog/core`, and let clients on the shared core opt in to it.
