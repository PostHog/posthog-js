---
'@posthog/ai': patch
---

Support @google/genai 2.32 Gemini Interactions: close the HTTP connection when a stream is cancelled and sum token usage across automatic continuation hops. On 2.32+, retries of one continuation hop share that hop's `httpOptions.timeout`.
