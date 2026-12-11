// PostHog's AI OpenTelemetry endpoint rejects requests with more than 100 spans
// with a non-retryable HTTP 400 that drops the whole batch.
export const MAX_SPANS_PER_REQUEST = 100
