---
'posthog-node': patch
---

Keep a capture batch the server asked to resend instead of dropping it: a batch whose last attempt gets a retryable status (408, 429, 500, 502, 503, 504) or carries `retry` results goes back on the queue for the next flush, a `Retry-After` delays that flush, and a `413` for several events halves the batch
