---
'@posthog/nextjs-config': patch
---

Delete Turbopack sourcemaps in readable folders even when another folder under `.next` cannot be read, and log the folders that could not be read instead of skipping the cleanup silently.
