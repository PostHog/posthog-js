---
'@posthog/ai': patch
---

Type-check apps that use `@posthog/ai` without installing every provider SDK. The root types no longer import `@ai-sdk/provider`, `openai`, or `@anthropic-ai/sdk`, and provider subpaths no longer import other providers' SDKs.
