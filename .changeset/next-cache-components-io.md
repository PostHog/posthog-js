---
'@posthog/next': minor
---

Stop Next.js 16.3+ from logging "encountered the unstable value `Date.now()` while prerendering" on every request when Cache Components and Partial Prefetching are on and you use `<PostHogProvider bootstrapFlags>`, `getPostHog()` or `withPostHogContext()`.

`@posthog/next` now needs Next.js 13.4 or later. To keep using it, upgrade Next.js to 13.4+, where the App Router left beta.
