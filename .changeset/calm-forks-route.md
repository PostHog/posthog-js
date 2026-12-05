---
'@posthog/browser-common': patch
'posthog-js': patch
'posthog-react-native': patch
---

Skipping an optional single-choice question no longer follows the open choice's branch. The last question now always ends the survey when it is skipped, its answer has no branch, or it uses next-question branching, instead of moving past the last question.
