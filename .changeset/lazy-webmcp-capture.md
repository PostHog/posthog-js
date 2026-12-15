---
'posthog-js': minor
---

Load WebMCP tool-call capture (`capture_webmcp`) on demand from `webmcp.js`, making `array.js`, `module.js` and `main.js` about 2.7 KB gzipped smaller; builds that never load extension scripts (`array.no-external.js`, `posthog-js/no-external`, `module.slim.no-external`, or `disable_external_dependency_loading: true`) no longer capture WebMCP calls or add `context`/`llm_model` to tools unless you use a build with extensions bundled (`array.full.no-external.js` or `posthog-js/full/no-external`) or `import 'posthog-js/dist/webmcp'`.
