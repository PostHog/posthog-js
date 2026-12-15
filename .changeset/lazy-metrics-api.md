---
'posthog-js': minor
'@posthog/types': patch
---

Load the `posthog.metrics` aggregator on demand from `metrics.js`, making `array.js`, `module.js` and `main.js` about 3 KB gzipped smaller; samples recorded before it loads are queued (up to 1000), and `array.no-external.js` and `posthog-js/no-external` keep it bundled, while `module.slim.no-external` and `disable_external_dependency_loading: true` no longer send `posthog.metrics` samples unless you `import 'posthog-js/dist/metrics'`.
