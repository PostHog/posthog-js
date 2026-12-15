---
'posthog-js': minor
'@posthog/types': patch
---

Load network request metrics (`metrics.network`) on demand from `network-metrics.js`, making `array.js`, `module.js` and `main.js` about 1 KB gzipped smaller; `array.no-external.js` and `posthog-js/no-external` keep it bundled, while `module.slim.no-external` and `disable_external_dependency_loading: true` no longer record network requests unless you `import 'posthog-js/dist/network-metrics'`.
