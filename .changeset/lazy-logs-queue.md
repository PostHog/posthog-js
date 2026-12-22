---
'posthog-js': minor
'@posthog/browser-common': patch
'@posthog/core': patch
'@posthog/types': patch
---

Load the `posthog.logs` queue on demand from `logs-client.js`, making `array.js`, `module.js` and `main.js` about 4 KB gzipped smaller; without that script (for example with `disable_external_dependency_loading: true`), logs are still sent but not retried unless you `import 'posthog-js/dist/logs-client'`.
