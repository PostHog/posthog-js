---
'posthog-react-native': minor
---

Size `captureAi()` events against the limit PostHog names for the project, kept across launches and 12000000 bytes until PostHog names it, let `captureAiMaxEventBytes` go up to 48000000, and send an AI event PostHog refuses as too large once more without its content. `captureAiMaxEventBytes` now bounds the event's serialized `properties` only, as PostHog measures it; before, it bounded the whole event. Stored AI events over a limit lowered since they were queued are now sent without their content instead of dropped.
