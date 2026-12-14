---
'posthog-js': minor
---

Load `capture_webmcp` tool-call capture on demand from `webmcp.js`, shrinking `module.js`, `array.js` and `main.js` by about 2.7 KB gzipped; builds that never load extension scripts (`posthog-js/no-external`, `module.slim.no-external`, `disable_external_dependency_loading: true`) need `import 'posthog-js/dist/webmcp'` to keep capturing WebMCP calls.
