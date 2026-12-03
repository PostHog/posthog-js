---
'@posthog/next': minor
---

Support Pages Router API routes (`NextApiRequest`, `NextApiResponse`) in `@posthog/next/pages` `createPostHog().getPostHog()` and export `PagesPostHogContext` (in TypeScript, unannotated `getDistinctId(ctx)` resolvers now receive `PagesPostHogContext`; annotate `ctx: GetServerSidePropsContext` if accessing `getServerSideProps`-only fields such as `resolvedUrl`)
