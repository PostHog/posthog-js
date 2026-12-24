---
'@posthog/next': minor
---

Support Pages Router API routes (`NextApiRequest`, `NextApiResponse`) in `@posthog/next/pages` `createPostHog().getPostHog()` and export `PagesPostHogContext`. Breaking for TypeScript callers of `@posthog/next/pages` `createPostHog({ getDistinctId })` or `PostHogDistinctIdResolver`: `ctx` is now typed as `PagesPostHogContext` (`{ req, res }`) rather than `GetServerSidePropsContext` — update resolvers annotated with `GetServerSidePropsContext` (or imported from root `@posthog/next`) to use `PagesPostHogContext` / `@posthog/next/pages`'s `PostHogDistinctIdResolver` and read request/session data from `ctx.req` and `ctx.res`.
