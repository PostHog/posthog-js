---
'@posthog/next': minor
---

Add `register`, `createRegister`, and `registerPostHog` instrumentation helpers to enable server-side Node.js exception autocapture without installing `posthog-node` directly. Import them from `@posthog/next/instrumentation` (for example `export { register, onRequestError } from '@posthog/next/instrumentation'`).
