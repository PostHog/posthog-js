---
'posthog-js': minor
---

Web experiments now load their HTML sanitizer on demand from a separate extension script, `web-experiments.js`, the same way session replay, surveys and other features load theirs. This makes `array.js`, `module.js` and `main.js` about 30 KB smaller. Like those features, builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or any build with `disable_external_dependency_loading: true`) no longer apply text and HTML changes from web experiments; CSS changes still apply. To keep them, use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`), or add `import 'posthog-js/dist/web-experiments'` next to your `posthog-js` import.
