---
'posthog-js': minor
'@posthog/types': patch
'@posthog/core': patch
---

Load the `posthog.metrics` aggregator on demand from `metrics.js`, making `array.js`, `module.js` and `main.js` about 3 KB gzipped smaller; samples recorded before it loads are queued (up to 1000), and `array.no-external.js`, `posthog-js/no-external` and the full bundles keep it bundled, while `module.slim.no-external` and lazy builds with `disable_external_dependency_loading: true` no longer send `posthog.metrics` samples unless you `import 'posthog-js/dist/metrics'` (snippet users switch to `array.no-external.js` or `array.full.js`).
