---
'@posthog/browser-common': patch
'posthog-js': patch
'@posthog/browser': patch
---

Fix surveys sending two completed `survey sent` events when a visitor quickly taps two auto-submitting choices or double-clicks Submit.
