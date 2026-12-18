---
'posthog-node': minor
'@posthog/core': minor
---

Size `captureAi()` events against the limit PostHog names for the project, 12000000 bytes until it does, add `captureAiMaxEventBytes` to configure it, and send an AI event PostHog refuses as too large once more without its content.
