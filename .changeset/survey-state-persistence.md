---
'posthog-js': patch
'@posthog/browser-common': patch
'@posthog/types': patch
---

Surveys now respect the `persistence` option: with `memory` or `cookie` persistence, survey state (seen, in progress, last shown date) is kept in memory instead of localStorage, so it no longer survives a page load.
