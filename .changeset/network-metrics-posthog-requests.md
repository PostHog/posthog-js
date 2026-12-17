---
'posthog-js': minor
'@posthog/types': minor
---

`metrics.network` records the SDK's own requests (`/flags`, remote config, events, recordings) as `http.client.request.duration`, including those that finish before `network-metrics.js` loads, and leaves out its metrics and logs exports. The experimental `metrics.flags` option and its `posthog.flags.request.*` metrics are removed. Every network sample gets `posthog.page.hidden` when the page was hidden, or the device slept, while the request was in flight; timed-out and aborted XHRs get the `error.type` a fetch would (`TimeoutError`, `AbortError`); and the new experimental `metrics.network.phases` option records Resource Timing phases as `posthog.http.client.phase.duration` with a `posthog.phase` attribute.
