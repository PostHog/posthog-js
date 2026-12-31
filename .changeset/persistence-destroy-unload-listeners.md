---
'posthog-js': patch
---

fix: a destroyed persistence no longer writes to storage when the page unloads, and destroy() saves any pending write first
