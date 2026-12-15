---
'@posthog/ai': patch
---

The LangChain callback handler now sends `$ai_time_to_first_token` on `$ai_generation` events for streamed runs, matching the OpenAI, Anthropic, Gemini and Vercel integrations. Runs that don't stream are unchanged. Cache hits, which replay the cached text through the token callback, don't get the property either.
