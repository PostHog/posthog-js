# PostHog Next.js package

Please see the main [PostHog docs](https://posthog.com/docs).

SDK usage examples and code snippets live in the official documentation so they stay up to date.

## Requirements

- App Router: Next.js 13.4 or later.
- Pages Router (`@posthog/next/pages`): Next.js 14.1 or later.

## Documentation

- [Next.js library docs](https://posthog.com/docs/libraries/next-js)

The optional `@posthog/next/otel` (App Router) and `@posthog/next/pages/otel` (Pages Router) entry points link Node.js server work to existing OpenTelemetry spans. Reuse your `createPostHog` configuration and add its processor to your existing tracer provider. Work that the callback starts keeps the request context after `withPostHogContext` returns or throws. It does not cover later component rendering, streamed response bodies, or the Edge runtime.

Server span enrichment follows parent spans observed by the processor. If the application sampler drops an intermediate span, the helper cannot prove the earlier server ancestor and leaves it unchanged. Recording spans created inside the callback still receive context. The integration does not change the sampler or guess ancestry from trace IDs.
