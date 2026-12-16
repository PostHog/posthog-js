---
'@posthog/ai': minor
---

OpenTelemetry: `enableFullAiCapture` now keeps base64 media in exported spans, read from the `client` by `PostHogSpanProcessor` and from a new `enableFullAiCapture` option on `PostHogTraceExporter`. Media is still replaced by placeholders by default. Spans too large for one request are now sent without their content, with `$ai_content_removal_reason`, instead of failing the whole request; a span still too large without its content is dropped with a warning.
