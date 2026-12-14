---
'posthog-react-native': patch
'@posthog/core': patch
---

Autocapture applies the browser's card number and SSN checks to a tapped element's text, props and capture attributes. Card numbers are cut out of text, and a prop or capture attribute that contains a card number or looks like an SSN (any 9-digit value) is no longer sent.
