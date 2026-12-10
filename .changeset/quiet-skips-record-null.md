---
'@posthog/core': patch
'@posthog/browser-common': patch
'posthog-js': patch
'posthog-react-native': patch
---

Skipping an optional survey question now records no answer (`null`) for every question type, instead of `""` for open text and `[]` for multiple choice. Blank text and empty lists no longer count as answers, so a survey dismissed or abandoned after only skipping is no longer reported as partially completed. With partial responses enabled, no in-progress `survey sent` event is sent until a question has an answer.
