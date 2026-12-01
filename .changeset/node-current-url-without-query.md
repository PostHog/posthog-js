---
'posthog-node': minor
---

Leave the query string out of `$current_url` in the Express and NestJS request context, as `$request_path` already does; pass any query parameters you need as event properties
