---
'posthog-react-native': patch
---

Find `hog` and `posthog-cli` in the app's `node_modules` during iOS builds when `npm` is not on Xcode's PATH, and run them with the node that `NODE_BINARY` names
