---
'posthog-node': minor
---

With `enableExceptionAutocapture`, capture the errors that `Bun.serve` handlers throw, with the request's properties. A `captureException` call for the same error in the app's `error` handler wins. An async `error` handler is waited for, for up to a minute, so a `captureException` call after an `await` wins too. The exception rate limiter applies, in buckets apart from those of process errors, so request errors never use up the buckets that process errors need. Request errors of every type also share one bucket: a burst of 99, then 100 every ten seconds. While clients for more than one project have exception autocapture on, these errors are not captured automatically.
