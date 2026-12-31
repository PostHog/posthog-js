---
'posthog-js': minor
'@posthog/browser-common': patch
---

Load survey event and action triggers with `surveys.js`, making `array.js` and `module.js` about 3 KB gzipped smaller; if you host or pin `surveys.js` yourself, update it with the SDK, or surveys with event or action triggers won't show.
