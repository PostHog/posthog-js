---
'@posthog/core': patch
'posthog-react-native': patch
'posthog-js-lite': patch
---

Discard in-flight feature flag responses evaluated before `reset()` or `identify()` changed the active user.
