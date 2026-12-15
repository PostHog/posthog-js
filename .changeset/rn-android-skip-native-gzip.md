---
'posthog-react-native': patch
---

Send capture requests uncompressed on Android, where React Native drops the gzip `Content-Encoding` header and the server rejected the batches
