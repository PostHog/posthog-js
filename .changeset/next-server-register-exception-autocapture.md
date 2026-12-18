---
'@posthog/next': minor
---

Add `registerPostHog` from `@posthog/next/instrumentation` to configure the shared server-side PostHog client once at startup (enabling Node.js process exception autocapture by default and configuring the Edge runtime without Node listeners).

Server clients are now cached strictly by `projectToken` per runtime rather than `(projectToken, host)`: callers omitting `host` inherit the registered host, conflicting downstream options log a deduplicated `console.error`, legacy downstream `options`/`serverOptions` are deprecated in favor of `registerPostHog({ serverOptions })`, and server getters plus `PostHogProvider` fall back to the sole registered project when no `projectToken` or environment variable is set.
