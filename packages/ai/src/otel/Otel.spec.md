# Otel

OpenTelemetry support in @posthog/ai: a span processor that turns AI SDK spans into PostHog AI events.

## invariants

- the span processor merges context into a copy of the span: With a `client` option, `PostHogSpanProcessor` snapshots the active PostHog context in `onStart` and merges it into a copy of the span in `onEnd`; the live span and other processors never see it.
- span attributes win over context properties: A span's own attributes win over context properties, which win over the context's distinct ID and session ID (exported as `$session_id`). The context's distinct ID is skipped when the span already names a user.
- media follows full AI capture: Exported spans replace base64 media with placeholders unless full AI capture is on: the `client`'s `enableFullAiCapture` for `PostHogSpanProcessor`, honoured only when the client's project token matches the processor's, the `enableFullAiCapture` option for `PostHogTraceExporter`. Tool-definition credentials are redacted either way, and privacy mode still removes all content.
- every request fits capture's OTel limit: A span larger than one request is exported without its content, with `$ai_content_removal_reason: "event_too_large"` and `$ai_event_bytes_before_removal`. A span still too large without its content is dropped with a warning. Requests hold at most 100 spans and at most `OTEL_REQUEST_BUDGET_BYTES` of encoded attributes, so one large span never fails the others.
- pending exports are bounded: `PostHogSpanProcessor` drops new AI spans, with one warning, while the spans waiting to be exported reach `MAX_PENDING_EXPORT_BYTES` or the batch queue's span count.
