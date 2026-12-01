---
'@posthog/core': patch
---

Turn session replay off when a `/flags` response returns `sessionRecording: false`, even if the cached remote config still holds a replay config
