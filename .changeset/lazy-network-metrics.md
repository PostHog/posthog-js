---
'posthog-js': minor
'@posthog/types': patch
---

Load network request metrics (`metrics.network`) on demand from `network-metrics.js`, making `array.js`, `module.js` and `main.js` about 1 KB gzipped smaller; builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or `disable_external_dependency_loading: true`) no longer record network requests unless you use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`) or `import 'posthog-js/dist/network-metrics'`.
