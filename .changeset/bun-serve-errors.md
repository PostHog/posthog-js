---
'posthog-node': minor
---

With `enableExceptionAutocapture`, capture the errors that `Bun.serve` handlers throw, with the request's properties. A `captureException` call for the same error in the app's `error` handler wins, and the exception rate limiter applies. While clients for more than one project have exception autocapture on, these errors are not captured automatically.
