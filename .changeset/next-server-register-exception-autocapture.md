---
'@posthog/next': minor
---

Add `registerPostHog` from `@posthog/next/instrumentation` to configure the shared server-side `posthog-node` client once at startup (enabling Node.js process exception autocapture by default and configuring the Edge runtime cache without Node listeners).

Server clients are now cached strictly by `projectToken` per runtime (`globalThis` on both Node and Edge) rather than `(projectToken, host)`: callers omitting `host` inherit the registered client's host, and passing conflicting options (including a different `host` or `beforeSend`) across entry points for the same `projectToken` is unsupported—the live client is reused and a deduplicated `console.error` names both callers and the ignored keys. Downstream `options` / `serverOptions` on `createPostHog`, `PostHogProvider`, `createOnRequestError`, and `createPostHogSpanContext` are deprecated in favor of `registerPostHog({ serverOptions })`, and server getters plus `PostHogProvider` fall back to the sole registered project when no `projectToken` or environment variable is set.
