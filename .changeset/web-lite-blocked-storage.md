---
'posthog-js-lite': patch
---

Stop `new PostHog()` from throwing when the browser blocks storage, for example in a sandboxed iframe or when the user blocks cookies. Reading `window.localStorage` or `window.sessionStorage` throws a `SecurityError` there, and this crashed the constructor for every `persistence` option, including `memory`. The blocked store is now skipped, as the main SDK does.
