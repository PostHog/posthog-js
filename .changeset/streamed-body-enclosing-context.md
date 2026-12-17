---
'posthog-node': patch
---

`instrumentRequest` and `posthogHonoMiddleware`: when a request copies its distinct ID or session ID from an enclosing `withContext` and that context is aborted, a streamed response body stops attributing later events to the copied identity, as the NestJS interceptor already does.
