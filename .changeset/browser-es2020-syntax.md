---
'posthog-js': minor
---

Ship ES2020 syntax, making `array.js`, `module.js` and `main.js` about 8 KB gzipped smaller; browsers older than Chrome and Edge 80, Firefox 74, Safari 13.1, iOS 13.4 or Opera 67 need `array.full.es5.js`, and webpack 4 builds need to transpile `posthog-js`
