---
'posthog-js': minor
'@posthog/types': patch
---

Load the `posthog.metrics` aggregator on demand from `metrics.js`, making `array.js`, `module.js` and `main.js` about 3 KB gzipped smaller; samples recorded before it loads are queued (up to 1000), and builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or `disable_external_dependency_loading: true`) no longer send `posthog.metrics` samples unless you use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`) or `import 'posthog-js/dist/metrics'`.
