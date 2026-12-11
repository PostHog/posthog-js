---
'@posthog/core': patch
'@posthog/browser-common': patch
'posthog-js': minor
'posthog-react-native': minor
---

Survey link questions can now hide their button with `hideButton`, so an announcement shows only its text and the close button. The button is hidden only when the link question is the survey's only question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys keep the button.
