---
'@posthog/ai': minor
---

Add `wrapOpenAI`, `wrapAnthropic` and `wrapGoogleGenAI` to instrument an existing SDK client, and deprecate the `PostHog*` client subclasses, which now call them. `instanceof PostHogGoogleGenAI` is no longer true for the constructed client, and the `Wrapped*` exports are now type aliases rather than classes. Gemini `interactions.create` calls that tracing does not cover, such as agent or background interactions, now reach the SDK without an event instead of being rejected.
