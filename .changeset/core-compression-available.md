---
'@posthog/core': patch
---

Let an SDK with its own gzip, such as React Native's native plugin, also compress the requests core sends, such as OTLP logs, where `CompressionStream` is missing
