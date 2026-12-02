---
'@posthog/nextjs-config': patch
---

Log an error when Turbopack sourcemaps were uploaded but could not be deleted, instead of skipping the cleanup silently.
