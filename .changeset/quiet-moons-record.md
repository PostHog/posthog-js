---
'posthog-react-native': minor
'@posthog/core': patch
---

Support session replay v2 trigger groups, and wait for the remote config before starting replay on a cold first launch. An explicit `stopSessionRecording()` is now kept across trigger re-evaluations, and a `startSessionRecording()` still waiting on trigger groups or the first config is kept across `reset()`.
