---
'@posthog/browser-common': minor
'posthog-js': minor
'posthog-react-native': minor
'@posthog/core': minor
---

Add a Skip action to optional survey questions and keep Submit disabled until the question is answered. The Skip label is configurable and translatable through the new `skipButtonText` appearance field. Tests that click Submit on an unanswered optional question need to click Skip (`.form-skip` on web) instead.
