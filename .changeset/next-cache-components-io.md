---
'@posthog/next': patch
---

Stop Next.js 16.3+ from logging "encountered the unstable value `Date.now()` while prerendering" on every request when Cache Components and Partial Prefetching are on and you use `<PostHogProvider bootstrapFlags>`, `getPostHog()` or `withPostHogContext()`.

App Router support now needs Next.js 13.4 or later. Pages Router support is unchanged.
