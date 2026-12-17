// PostHog's AI OpenTelemetry endpoint rejects requests with more than 100 spans
// with a non-retryable HTTP 400 that drops the whole batch.
export const MAX_SPANS_PER_REQUEST = 100

// Capture reads at most 4,194,304 bytes of a decompressed OTel request; the rest of the
// budget is left for the resource and the parts of each span outside its attributes.
export const OTEL_REQUEST_BUDGET_BYTES = 3_900_000
export const SPAN_ENVELOPE_BYTES = 1_000

// With full AI capture each queued span can hold megabytes of media, so the spans waiting to be
// exported are bounded by bytes as well as by the batch processor's span count.
export const MAX_PENDING_EXPORT_BYTES = 100_000_000
