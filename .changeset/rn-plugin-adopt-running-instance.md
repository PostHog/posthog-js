---
'@posthog/react-native-plugin': patch
---

Keep native identity, consent, session replay and push following JS after a JS reload or when PostHog was set up natively first. A native instance from another project keeps its own identity and data, and only an opt-out from JS reaches it
