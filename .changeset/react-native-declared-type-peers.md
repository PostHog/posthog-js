---
'posthog-react-native': patch
---

Declare `react` and `react-native` as peer dependencies and `metro` as an optional one, since the published types import them. The root types no longer import `@posthog/react-native-plugin`, so apps without the native plugin type-check.
