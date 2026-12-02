---
'@posthog/next': patch
---

Preserve Next.js `basePath` and trailing slashes in `PostHogPageView` `$current_url`, route `/static/*` and `/array/*` middleware proxy paths to PostHog assets hosts, fix `withContext` proxy nesting, deduplicate `clientCache` initialization, and sanitize tracing headers
