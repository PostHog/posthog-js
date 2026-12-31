---
'posthog-js': patch
'@posthog/browser-common': patch
---

Load the surveys script on the first surveys API call instead of on every page when a project has no active surveys.
