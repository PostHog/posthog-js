# @posthog/next

## 1.5.1

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/core@1.75.0
  - @posthog/browser-common@0.17.0
  - posthog-js@1.468.0
  - posthog-node@6.15.0

## 1.5.0

### Minor Changes

- [#6056](https://github.com/PostHog/posthog-js/pull/6056) [`9d5f36f`](https://github.com/PostHog/posthog-js/commit/9d5f36fc25880b81e1fced0705c38a1bfea90a05) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `PostHogErrorBoundary` (and `PostHogErrorBoundaryProps` / `PostHogErrorBoundaryFallbackProps`) to `@posthog/next` and `@posthog/next/pages`, rethrowing Next.js control-flow errors (`notFound()`, `redirect()`, etc.)
  (2026-12-30)

### Patch Changes

- Updated dependencies [[`3ea947a`](https://github.com/PostHog/posthog-js/commit/3ea947a8f4754723262f23dab5fa88e6b3d3044f), [`1f15466`](https://github.com/PostHog/posthog-js/commit/1f154661d885db418a33c33aa11f3de7a30d5485), [`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - posthog-js@1.467.18
  - @posthog/core@1.74.9
  - @posthog/browser-common@0.16.21
  - posthog-node@6.14.1

## 1.4.0

### Minor Changes

- [#6057](https://github.com/PostHog/posthog-js/pull/6057) [`2070932`](https://github.com/PostHog/posthog-js/commit/20709321ca83b286f9cbe87551fe19ce6a005c0f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `captureGlobalError` helper for capturing client-side exceptions from Next.js App Router `app/global-error.tsx` without installing `posthog-js` directly.
  (2026-12-23)

### Patch Changes

- Updated dependencies [[`76bee03`](https://github.com/PostHog/posthog-js/commit/76bee030d05a9760126bec6551cf20175775ec17)]:
  - posthog-js@1.467.11

## 1.3.0

### Minor Changes

- [#6221](https://github.com/PostHog/posthog-js/pull/6221) [`ca71dae`](https://github.com/PostHog/posthog-js/commit/ca71dae16ef5a1fa3c19e88101d770918b31b77c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `@posthog/next/server` subpath exporting `getServerPostHog`, `shutdownPostHog`, and `registerPostHog` for request-free server usage (such as `generateStaticParams`, `after()`, cron jobs, Edge routes, and standalone scripts). `getServerPostHog` accepts only a project selector (`{ projectToken? }`), lazily creates a default client when unregistered, and falls back to the sole registered project; `shutdownPostHog` drains and evicts cached clients while retaining `registerPostHog` configuration across recreation.
  (2026-12-22)

- [#6059](https://github.com/PostHog/posthog-js/pull/6059) [`37a1014`](https://github.com/PostHog/posthog-js/commit/37a10145b0977ded9b49fa5614c06c8dd7bef69b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `registerPostHog` from `@posthog/next/instrumentation` to configure the shared server-side PostHog client once at startup (enabling Node.js process exception autocapture by default and configuring the Edge runtime without Node listeners).

  Server clients are now cached strictly by `projectToken` per runtime rather than `(projectToken, host)`: callers omitting `host` inherit the registered host, conflicting downstream options log a deduplicated `console.error`, legacy downstream `options`/`serverOptions` are deprecated in favor of `registerPostHog({ serverOptions })`, and server getters plus `PostHogProvider` fall back to the sole registered project when no `projectToken` or environment variable is set. (2026-12-22)

### Patch Changes

- Updated dependencies [[`28c1dfa`](https://github.com/PostHog/posthog-js/commit/28c1dfafeb11013480e25267543162adb45ed7a3)]:
  - posthog-js@1.467.7

## 1.2.0

### Minor Changes

- [#6283](https://github.com/PostHog/posthog-js/pull/6283) [`5debf2a`](https://github.com/PostHog/posthog-js/commit/5debf2aea6077a3a9c09127cd7288dca80ceed63) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop Next.js 16.3+ from logging "encountered the unstable value `Date.now()` while prerendering" on every request when Cache Components and Partial Prefetching are on and you use `<PostHogProvider bootstrapFlags>`, `getPostHog()` or `withPostHogContext()`.

  `@posthog/next` now needs Next.js 13.4 or later. To keep using it, upgrade Next.js to 13.4+, where the App Router left beta. (2026-12-21)

## 1.1.1

### Patch Changes

- Updated dependencies [[`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545), [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e), [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e)]:
  - posthog-js@1.458.0
  - @posthog/browser-common@0.16.0
  - @posthog/core@1.72.0

## 1.1.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0

## 1.0.0

### Major Changes

- [#5971](https://github.com/PostHog/posthog-js/pull/5971) [`8752e66`](https://github.com/PostHog/posthog-js/commit/8752e66681afa4687387889a54fe5a4d23288cb9) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Release `@posthog/next` v1.0.0 breaking changes:
  - Upgrade `posthog-node` dependency to v6 (Capture v1); see https://posthog.com/docs/libraries/node/migration if you use `getPostHog()`, `serverOptions`, or a custom reverse proxy
  - Unify middleware and server consent configuration onto `consent?: ConsentConfig` (replacing `consentCookieName` / `consentCookiePrefix`, enforcing server-side opt-out, and making `seedAnonymousCookie: false` a pure cookie-seeding toggle)
  - Align `PostHogPageView` and `PostHogProvider` defaults with `posthog-js`: trigger `$pageview` on initial mount and pathname changes only (call `posthog.capture('$pageview')` manually if your app relies on query- or hash-triggered pageviews) and strip URL `#hash` fragments by default (override via `clientOptions={{ disable_capture_url_hashes: false }}`)
  - Reject secret keys (`phx_`, `phs_`, etc.) in `PostHogProvider` and `postHogMiddleware`, allowlist forwarded proxy headers and validate proxy URLs in `postHogMiddleware`, and ignore global singleton mutators (`register`, `shutdown`, `optOut`, etc.) on request-scoped server clients (2026-12-04)

### Minor Changes

- [#5971](https://github.com/PostHog/posthog-js/pull/5971) [`8752e66`](https://github.com/PostHog/posthog-js/commit/8752e66681afa4687387889a54fe5a4d23288cb9) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `@posthog/next` v1.0.0 features:
  - Support `projectToken` and `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (deprecating `apiKey` and `NEXT_PUBLIC_POSTHOG_KEY`, which continue to work as fallbacks)
  - Enable `$pageleave` capture while `PostHogPageView` is mounted (unless `capture_pageleave: false`), automatically derive `ui_host` for relative proxy paths, and apply `mask_personal_data_properties` / `custom_personal_data_properties` to `$pageview` `$current_url` (2026-12-04)

### Patch Changes

- [#6053](https://github.com/PostHog/posthog-js/pull/6053) [`acdf36a`](https://github.com/PostHog/posthog-js/commit/acdf36ab3e384d188c56905fd05260377a1d88dc) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Treat empty or unrecognized consent cookie values as pending in `isOptedOut`, deferring to `opt_out_capturing_by_default` to match the browser SDK's `ConsentManager`.
  (2026-12-04)

- [#5971](https://github.com/PostHog/posthog-js/pull/5971) [`8752e66`](https://github.com/PostHog/posthog-js/commit/8752e66681afa4687387889a54fe5a4d23288cb9) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Preserve Next.js `basePath` and trailing slashes in `PostHogPageView` `$current_url`, route `/static/*` and `/array/*` middleware proxy paths to PostHog assets hosts, fix `withContext` proxy nesting, deduplicate `clientCache` initialization, and sanitize tracing headers
  (2026-12-04)
- Updated dependencies [[`acdf36a`](https://github.com/PostHog/posthog-js/commit/acdf36ab3e384d188c56905fd05260377a1d88dc), [`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37)]:
  - @posthog/core@1.71.1
  - posthog-js@1.457.6
  - @posthog/browser-common@0.15.4

## 0.11.1

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Require posthog-node 5.58.0 or later, the first version with the span-context helpers they use.
  (2026-11-17)
- Updated dependencies [[`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff)]:
  - @posthog/core@1.69.0
  - posthog-node@6.0.0

## 0.11.0

### Minor Changes

- [#5473](https://github.com/PostHog/posthog-js/pull/5473) [`5c8f314`](https://github.com/PostHog/posthog-js/commit/5c8f3140d68c0bd3b437958afd1e4ced33f4f83a) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - feat: `onRequestError` takes identity from PostHog tracing headers before the cookie, drops a cookie session that posthog-js would have ended, and adds the request URL, method, path and user agent. New `withPostHogProxy` captures errors thrown in `proxy.ts` or middleware without delaying the response. Errors that escape middleware or a proxy are marked unhandled.
  (2026-11-03)

### Patch Changes

- Updated dependencies [[`5c8f314`](https://github.com/PostHog/posthog-js/commit/5c8f3140d68c0bd3b437958afd1e4ced33f4f83a)]:
  - @posthog/core@1.63.0

## 0.10.0

### Minor Changes

- [#5315](https://github.com/PostHog/posthog-js/pull/5315) [`e4df2d5`](https://github.com/PostHog/posthog-js/commit/e4df2d57bb242c2d5c107f4f8b0a9edc8557a749) Thanks [@pauldambra](https://github.com/pauldambra)! - Add an optional Node.js App Router span context bridge that reuses the configured PostHog client and request identity.
  (2026-10-28)

### Patch Changes

- Updated dependencies [[`096131d`](https://github.com/PostHog/posthog-js/commit/096131dc7cf6115217996ff8fccace5598ed1e31), [`34833f2`](https://github.com/PostHog/posthog-js/commit/34833f2df9a6252a6dd03bcc19ca6af755a23953)]:
  - posthog-node@5.58.0
  - posthog-js@1.441.2

## 0.9.0

### Minor Changes

- [#4656](https://github.com/PostHog/posthog-js/pull/4656) [`39aa650`](https://github.com/PostHog/posthog-js/commit/39aa650d4acf4d669916e846364c13ce5cd28197) Thanks [@marandaneto](https://github.com/marandaneto)! - Add opt-in `$route` template capture for App Router and Pages Router pageviews.
  (2026-09-01)

### Patch Changes

- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`aa72a36`](https://github.com/PostHog/posthog-js/commit/aa72a36930f09f8db0971e9077e852d1c76f3879), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6309cb2`](https://github.com/PostHog/posthog-js/commit/6309cb22e3f1b419d232f7bfbd1656917d4e24dc), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a), [`ec550b8`](https://github.com/PostHog/posthog-js/commit/ec550b82797caafb79cdd87bde1a59c7991f37f6), [`6d6091e`](https://github.com/PostHog/posthog-js/commit/6d6091e0b335d27b1aa94ea725fec0842aaa9463), [`0cddefe`](https://github.com/PostHog/posthog-js/commit/0cddefe2e84d0bd8c85cf53f5d65b5fd4318d9cf), [`cee2280`](https://github.com/PostHog/posthog-js/commit/cee22804dfbedae447808d1615b5b27315d08f45), [`5874d1c`](https://github.com/PostHog/posthog-js/commit/5874d1c9f1e8cb9bf70600698a102498f876c24a), [`1406e04`](https://github.com/PostHog/posthog-js/commit/1406e04745d3828528a3709377810015927ba036), [`e7f5733`](https://github.com/PostHog/posthog-js/commit/e7f5733c368f83795e88572ba16e736176460e67), [`5c6ab6f`](https://github.com/PostHog/posthog-js/commit/5c6ab6f8372edacb1500d3d459b713f622b6a993)]:
  - @posthog/core@1.50.0
  - posthog-node@5.51.5
  - posthog-js@1.423.0

## 0.8.6

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)
- Updated dependencies [[`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916), [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259)]:
  - @posthog/core@1.48.6
  - posthog-js@1.418.6
  - posthog-node@5.49.2

## 0.8.5

### Patch Changes

- [#4568](https://github.com/PostHog/posthog-js/pull/4568) [`de7de16`](https://github.com/PostHog/posthog-js/commit/de7de16eb992ca03b07de627dbc4fb06901164b1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix request routing in the Next.js middleware proxy.
  (2026-08-19)
- Updated dependencies [[`3e0edff`](https://github.com/PostHog/posthog-js/commit/3e0edff32a6a6285876026fae35a402d7faef004)]:
  - posthog-js@1.418.2

## 0.8.4

### Patch Changes

- [#4170](https://github.com/PostHog/posthog-js/pull/4170) [`ba536ba`](https://github.com/PostHog/posthog-js/commit/ba536bab0bf703d2416ba4da477c08fb7165ace3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Let Next.js dynamic rendering bailouts propagate when bootstrapping flags.
  (2026-07-16)

- [#4169](https://github.com/PostHog/posthog-js/pull/4169) [`faf3e7d`](https://github.com/PostHog/posthog-js/commit/faf3e7dbc296dde8d936bbc1ac07eac83b40d4b1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Require the Pages Router request context in server identity resolver types.
  (2026-07-16)
- Updated dependencies [[`06d19a2`](https://github.com/PostHog/posthog-js/commit/06d19a2c5ab7801971219f8b50131f19e5f0ed17)]:
  - @posthog/core@1.43.1
  - posthog-node@5.45.2

## 0.8.3

### Patch Changes

- [#4152](https://github.com/PostHog/posthog-js/pull/4152) [`2578f08`](https://github.com/PostHog/posthog-js/commit/2578f082f57cbd5588c58065b97a2f737a14578b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Remove the Pages Router `PostHogProvider.bootstrap` prop; move its value to `clientOptions.bootstrap`. For App Router server-evaluated bootstrap, use fresh evaluated flags and payloads while preserving configured identity and session fields.
  (2026-07-16)

## 0.8.2

### Patch Changes

- [#4150](https://github.com/PostHog/posthog-js/pull/4150) [`2e9405b`](https://github.com/PostHog/posthog-js/commit/2e9405bd26388332b316bc4569c90e1c99df4b34) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix Pages Router SSR feature flag hooks when Node loads the CommonJS posthog-js entrypoint.
  (2026-07-16)

## 0.8.1

### Patch Changes

- [#4093](https://github.com/PostHog/posthog-js/pull/4093) [`4da3b41`](https://github.com/PostHog/posthog-js/commit/4da3b414bf14213c27788b2e25c9d632e23ce91e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Dedupe `getDistinctId` resolution per request in the App Router: repeated `getPostHog()` calls within one request (e.g. across a layout and its pages) now share a single resolver invocation, keyed on the request's `headers()` instance.
  (2026-07-14)

## 0.8.0

### Minor Changes

- [#4091](https://github.com/PostHog/posthog-js/pull/4091) [`3336dbf`](https://github.com/PostHog/posthog-js/commit/3336dbfb3fd0573b81fe6de5bda8e0aaaee3d23c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Replace the `getPostHog` and `getServerSidePostHog` exports with a `createPostHog()` factory. Configure PostHog once in a shared module — including an optional `getDistinctId` resolver that attributes server-side events and feature flags to the authenticated user — and use the returned `getPostHog` everywhere.

  ```ts
  import "server-only";
  import { createPostHog } from "@posthog/next";

  export const { getPostHog } = createPostHog();
  ```

  Pass `getDistinctId` to resolve identity from your auth session:

  ```ts
  import "server-only";
  import { createPostHog } from "@posthog/next";
  import { auth } from "@/auth";

  export const { getPostHog } = createPostHog({
    getDistinctId: async () => (await auth())?.user?.id,
  });
  ```

  In the Pages Router, import from `@posthog/next/pages`; the returned `getPostHog(ctx)` requires the `GetServerSidePropsContext` and passes it to the resolver:

  ```ts
  import { createPostHog } from "@posthog/next/pages";

  export const { getPostHog } = createPostHog({
    getDistinctId: async (ctx) =>
      ctx
        ? (await getServerSession(ctx.req, ctx.res, authOptions))?.user?.id
        : undefined,
  });
  ```

  Call sites are unchanged apart from the import. `getPostHog` is still async, `ctx` is still required in the Pages Router, and per-call `apiKey`/`options` move into `createPostHog()`:

  ```ts
  // Before
  import { getPostHog } from "@posthog/next";
  const posthog = await getPostHog(apiKey, { host });

  // After
  import { getPostHog } from "@/lib/posthog";
  const posthog = await getPostHog();
  ```

  In the Pages Router, `getServerSidePostHog(ctx)` becomes `getPostHog(ctx)`. (2026-07-09)

### Patch Changes

- [#4091](https://github.com/PostHog/posthog-js/pull/4091) [`3336dbf`](https://github.com/PostHog/posthog-js/commit/3336dbfb3fd0573b81fe6de5bda8e0aaaee3d23c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix Pages Router server clients to apply request context after async initialization: the Pages Router path of `createPostHog().getPostHog(ctx)` now wraps method calls in `withContext` instead of calling `enterContext`, which does not propagate back to the caller across the helper's await boundary.
  (2026-07-09)
- Updated dependencies [[`e6b5ab2`](https://github.com/PostHog/posthog-js/commit/e6b5ab21acb5c14f903af6fcd84118fb474a7563), [`d0e531a`](https://github.com/PostHog/posthog-js/commit/d0e531af583fd47c6a9f1d11de421398db55f0c8)]:
  - @posthog/core@1.40.1

## 0.7.2

### Patch Changes

- [#4092](https://github.com/PostHog/posthog-js/pull/4092) [`335dd05`](https://github.com/PostHog/posthog-js/commit/335dd05f418c8d9127f12a8b8619b5b514d279b5) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix `@posthog/next/pages` in Pages Router server bundles so server APIs like `getServerSideProps` resolve correctly instead of importing the client entrypoint.
  (2026-07-08)

## 0.7.1

### Patch Changes

- [#4055](https://github.com/PostHog/posthog-js/pull/4055) [`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry `/flags` requests that receive HTTP 502 or 504 responses across SDKs that use the shared core flags client.
  (2026-07-02)
- Updated dependencies [[`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0)]:
  - @posthog/core@1.39.4
  - posthog-node@5.39.3

## 0.7.0

### Minor Changes

- [#3941](https://github.com/PostHog/posthog-js/pull/3941) [`e76e878`](https://github.com/PostHog/posthog-js/commit/e76e878fd9ef20bb08c6b8c66aa75cdf2516ab8d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Enable same-origin client-side tracing headers by default
  (2026-06-24)

## 0.6.0

### Minor Changes

- [#3925](https://github.com/PostHog/posthog-js/pull/3925) [`1b0191c`](https://github.com/PostHog/posthog-js/commit/1b0191cfa3b0d326358fe0fba1c3dfa014abad5d) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Enable exception capture by default.
  - Client-side PostHog initialization now sets `capture_exceptions: true` by default. Pass `clientOptions.capture_exceptions` to override this.
  - Apps can export `onRequestError` from `@posthog/next` in `instrumentation.ts` to capture server-side request errors handled by Next.js, including in the Edge runtime.
  - Alternatively, import `captureRequestError` and call it from `onRequestError`. (2026-06-23)

### Patch Changes

- Updated dependencies [[`6391106`](https://github.com/PostHog/posthog-js/commit/6391106fd4bcbddb9a63a13338929a4c1918a70a)]:
  - posthog-node@5.38.4

## 0.5.0

### Minor Changes

- [#3921](https://github.com/PostHog/posthog-js/pull/3921) [`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `disable_capture_url_hashes` to strip URL fragments from automatically captured URLs. It is disabled by default for backwards compatibility, and enabled automatically when `config.defaults` is `'2026-06-25'` or later. Enabling it (either explicitly or via the `'2026-06-25'` defaults) is a breaking behavior change for SPAs that rely on URL hashes for routing or analytics, because hash-based routes will be collapsed to the same URL without the fragment in fields such as `$current_url`, `$initial_current_url`, `$session_entry_url`, autocapture `$elements[*].attr__href`, `$external_click_url`, replay `href` URLs, heatmaps, web vitals `$current_url`, logs `url.full`, conversations `current_url`/`request_url`, or Next.js Pages Router `$pageview` `$current_url`.

  If you only want to capture some hashes, leave hash capture enabled and use `before_send` to remove or redact sensitive hash values before events are sent. (2026-06-23)

### Patch Changes

- Updated dependencies [[`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad)]:
  - posthog-js@1.393.0
  - @posthog/core@1.36.0

## 0.4.97

### Patch Changes

- [#3886](https://github.com/PostHog/posthog-js/pull/3886) [`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending deprecated no-op top-level `type`, `library`, and `library_version` fields in event batch payloads. Use `properties.$lib` and `properties.$lib_version` for SDK metadata; legacy queued `library` and `library_version` values are used as fallbacks when the official `$` properties are missing.
  (2026-06-18)
- Updated dependencies [[`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561)]:
  - @posthog/core@1.35.2
  - posthog-node@5.38.1

## 0.4.96

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad), [`d3a9462`](https://github.com/PostHog/posthog-js/commit/d3a9462b8b21994764bdd2802973d82ffe472294)]:
  - posthog-js@1.386.7
  - @posthog/core@1.32.4
  - posthog-node@5.37.1
  - @posthog/react@1.10.2

## 0.4.95

### Patch Changes

- Updated dependencies [[`5ddfd44`](https://github.com/PostHog/posthog-js/commit/5ddfd44d21ebcc17df65466dd03226e278e4a89d), [`dbf2377`](https://github.com/PostHog/posthog-js/commit/dbf23777e1c14a811c67697684d56145518ebe16), [`21441a8`](https://github.com/PostHog/posthog-js/commit/21441a8203006ca878d89cdd60cd21beec1bb537)]:
  - posthog-js@1.386.3
  - @posthog/core@1.32.3
  - posthog-node@5.36.17

## 0.4.94

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - posthog-js@1.386.2
  - posthog-node@5.36.16

## 0.4.93

### Patch Changes

- Updated dependencies [[`93e0461`](https://github.com/PostHog/posthog-js/commit/93e046108d889a9b5b322f7083d81e29f88bc8a3), [`6da86d0`](https://github.com/PostHog/posthog-js/commit/6da86d047414029c91b9b6f9b24dd4ebc36709ad)]:
  - posthog-js@1.386.1
  - @posthog/core@1.32.1
  - posthog-node@5.36.15

## 0.4.92

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - posthog-js@1.386.0
  - @posthog/core@1.32.0
  - posthog-node@5.36.14

## 0.4.91

### Patch Changes

- Updated dependencies [[`c11794d`](https://github.com/PostHog/posthog-js/commit/c11794dd5fbb73d99bb88600ae487f8f08f625be), [`23b2af1`](https://github.com/PostHog/posthog-js/commit/23b2af19031527c8a9934535915db5d15b6abd94), [`f601c49`](https://github.com/PostHog/posthog-js/commit/f601c496338ed0be8853f94160ee3edca542ac7d)]:
  - posthog-js@1.385.0
  - @posthog/core@1.31.4
  - posthog-node@5.36.13

## 0.4.90

### Patch Changes

- Updated dependencies [[`2d21ada`](https://github.com/PostHog/posthog-js/commit/2d21ada24479c0d4f561dd3b6f5922ce3f8e4afd)]:
  - posthog-js@1.384.3
  - @posthog/core@1.31.3
  - posthog-node@5.36.12

## 0.4.89

### Patch Changes

- Updated dependencies [[`d9462b3`](https://github.com/PostHog/posthog-js/commit/d9462b3567a0b7c9b755552c303814b6fcbe3a97)]:
  - posthog-js@1.384.2
  - @posthog/core@1.31.2
  - posthog-node@5.36.11

## 0.4.88

### Patch Changes

- Updated dependencies [[`0e22d77`](https://github.com/PostHog/posthog-js/commit/0e22d778a439188f32294b5932194efe86ad1e6a)]:
  - posthog-js@1.384.1
  - @posthog/core@1.31.1
  - posthog-node@5.36.10

## 0.4.87

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - posthog-js@1.384.0
  - @posthog/core@1.31.0
  - posthog-node@5.36.9

## 0.4.86

### Patch Changes

- Updated dependencies [[`783ba46`](https://github.com/PostHog/posthog-js/commit/783ba461b0916c3f379c227d08470687d38d0768)]:
  - posthog-js@1.383.3
  - @posthog/core@1.30.14
  - posthog-node@5.36.8

## 0.4.85

### Patch Changes

- Updated dependencies [[`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6)]:
  - posthog-js@1.383.2
  - posthog-node@5.36.7
  - @posthog/react@1.10.1
  - @posthog/core@1.30.13

## 0.4.84

### Patch Changes

- Updated dependencies [[`e481b0c`](https://github.com/PostHog/posthog-js/commit/e481b0c9c52b5f67dba351f7f140958f99da9854)]:
  - posthog-js@1.383.1
  - @posthog/core@1.30.12
  - posthog-node@5.36.6

## 0.4.83

### Patch Changes

- Updated dependencies [[`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767), [`393f9e2`](https://github.com/PostHog/posthog-js/commit/393f9e2a4697c6ffe52402cad6fb8550b48b5e00)]:
  - posthog-js@1.383.0
  - @posthog/core@1.30.11
  - posthog-node@5.36.5

## 0.4.82

### Patch Changes

- Updated dependencies [[`9877710`](https://github.com/PostHog/posthog-js/commit/98777104a586651f27c0838c7377209e556d5511)]:
  - posthog-js@1.382.0
  - @posthog/core@1.30.10
  - posthog-node@5.36.4

## 0.4.81

### Patch Changes

- Updated dependencies [[`a7bd828`](https://github.com/PostHog/posthog-js/commit/a7bd828050d070e1b88eb69c3f9db71c5d08f446)]:
  - posthog-js@1.381.0
  - @posthog/core@1.30.9
  - posthog-node@5.36.3

## 0.4.80

### Patch Changes

- Updated dependencies [[`ced0039`](https://github.com/PostHog/posthog-js/commit/ced00399ed5f44018412d4b4bb214b8252e48bdb)]:
  - posthog-js@1.380.1
  - @posthog/core@1.30.8
  - posthog-node@5.36.2

## 0.4.79

### Patch Changes

- Updated dependencies [[`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7), [`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7)]:
  - posthog-js@1.380.0
  - @posthog/core@1.30.7
  - posthog-node@5.36.1

## 0.4.78

### Patch Changes

- Updated dependencies [[`9287c87`](https://github.com/PostHog/posthog-js/commit/9287c87b7d4cf00160269d0cc648074f27c0847a)]:
  - posthog-node@5.36.0

## 0.4.77

### Patch Changes

- Updated dependencies [[`32de5d2`](https://github.com/PostHog/posthog-js/commit/32de5d2a061f04dc852b1cf31f63af5b86121f46)]:
  - posthog-js@1.379.3
  - @posthog/core@1.30.6
  - posthog-node@5.35.15

## 0.4.76

### Patch Changes

- Updated dependencies [[`374962a`](https://github.com/PostHog/posthog-js/commit/374962a01267a37e9dedf44e0848ece4b3562749)]:
  - posthog-js@1.379.2
  - @posthog/core@1.30.5
  - posthog-node@5.35.14

## 0.4.75

### Patch Changes

- Updated dependencies [[`4a27ced`](https://github.com/PostHog/posthog-js/commit/4a27ced9567cf6aa6d5044fe3a0378f730661cfe), [`1688b38`](https://github.com/PostHog/posthog-js/commit/1688b380a27a57d6439d0bca936019a3fd6d63e2)]:
  - posthog-js@1.379.1
  - @posthog/core@1.30.4
  - posthog-node@5.35.13

## 0.4.74

### Patch Changes

- Updated dependencies [[`c487070`](https://github.com/PostHog/posthog-js/commit/c48707071586135de3357bf94e4165605c93e321)]:
  - posthog-js@1.379.0
  - @posthog/core@1.30.3
  - posthog-node@5.35.12

## 0.4.73

### Patch Changes

- Updated dependencies [[`3aff16e`](https://github.com/PostHog/posthog-js/commit/3aff16e98540e659be4158a784fe38ef755f878e)]:
  - @posthog/react@1.10.0

## 0.4.72

### Patch Changes

- Updated dependencies [[`8fcf40d`](https://github.com/PostHog/posthog-js/commit/8fcf40d3798a107f446dd75b13b81088eac1ab2c)]:
  - posthog-js@1.378.1
  - @posthog/core@1.30.2
  - posthog-node@5.35.11

## 0.4.71

### Patch Changes

- Updated dependencies [[`8181354`](https://github.com/PostHog/posthog-js/commit/8181354cae602f3f2b5e8c5b5bcd2e090e25edcc)]:
  - posthog-js@1.378.0
  - @posthog/core@1.30.1
  - posthog-node@5.35.10

## 0.4.70

### Patch Changes

- Updated dependencies [[`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45), [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - posthog-js@1.377.0
  - posthog-node@5.35.9
  - @posthog/core@1.30.0

## 0.4.69

### Patch Changes

- Updated dependencies [[`663e250`](https://github.com/PostHog/posthog-js/commit/663e250b10df6bcadf42b7938fa3a77fb91f427b)]:
  - posthog-js@1.376.6
  - @posthog/core@1.29.15
  - posthog-node@5.35.8

## 0.4.68

### Patch Changes

- Updated dependencies [[`66cbc59`](https://github.com/PostHog/posthog-js/commit/66cbc5987427d539999834a2db3f0110ba6bd8c5), [`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - posthog-js@1.376.5
  - @posthog/core@1.29.14
  - posthog-node@5.35.7

## 0.4.67

### Patch Changes

- Updated dependencies [[`f59f35a`](https://github.com/PostHog/posthog-js/commit/f59f35ac5a6a0aa98be5f3ea3b88370df8d398aa), [`f01cd93`](https://github.com/PostHog/posthog-js/commit/f01cd939e096820b84666a463a61775ef69ce4c4), [`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874), [`cc71f3f`](https://github.com/PostHog/posthog-js/commit/cc71f3fa1f87838c28a68e593cd3f274f63db397), [`e1ff722`](https://github.com/PostHog/posthog-js/commit/e1ff722bf0bd333ffdf5d077f8f60893aaf7ef5e)]:
  - posthog-js@1.376.4
  - @posthog/core@1.29.13
  - posthog-node@5.35.6

## 0.4.66

### Patch Changes

- Updated dependencies [[`9cac1f6`](https://github.com/PostHog/posthog-js/commit/9cac1f650ed994a067bbffc5ec16b6d4dc65254f)]:
  - posthog-js@1.376.3
  - @posthog/core@1.29.12
  - posthog-node@5.35.5

## 0.4.65

### Patch Changes

- Updated dependencies [[`cafa9cc`](https://github.com/PostHog/posthog-js/commit/cafa9cc786a07613677ec16f2fc9f0c4e833a12c)]:
  - posthog-js@1.376.2
  - @posthog/core@1.29.11
  - posthog-node@5.35.4

## 0.4.64

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10
  - posthog-js@1.376.1
  - posthog-node@5.35.3

## 0.4.63

### Patch Changes

- Updated dependencies [[`5d7a2d3`](https://github.com/PostHog/posthog-js/commit/5d7a2d336befb9c2b7be9ff1961d674623d33901)]:
  - posthog-node@5.35.2

## 0.4.62

### Patch Changes

- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda), [`6e8d349`](https://github.com/PostHog/posthog-js/commit/6e8d3495d0a29076aeea5220e19e646aeb7f063f)]:
  - posthog-js@1.376.0
  - @posthog/core@1.29.9
  - posthog-node@5.35.1

## 0.4.61

### Patch Changes

- Updated dependencies [[`2e1d5f4`](https://github.com/PostHog/posthog-js/commit/2e1d5f4081c98a04e6a16f57e42491911453994d), [`18ea8b5`](https://github.com/PostHog/posthog-js/commit/18ea8b53f608607075c93bc18b29be8dfd41eb3f)]:
  - posthog-js@1.375.0
  - posthog-node@5.35.0
  - @posthog/core@1.29.8

## 0.4.60

### Patch Changes

- Updated dependencies [[`f42f371`](https://github.com/PostHog/posthog-js/commit/f42f3710f8e8788ecffce742face8ad34db3ef1c)]:
  - posthog-node@5.34.10

## 0.4.59

### Patch Changes

- [#3646](https://github.com/PostHog/posthog-js/pull/3646) [`4f87827`](https://github.com/PostHog/posthog-js/commit/4f87827dda9c102a6deded986f2afd9fdddfb2e5) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid throwing or initializing PostHogProvider when no API key or client is provided
  (2026-05-21)
- Updated dependencies [[`87e2145`](https://github.com/PostHog/posthog-js/commit/87e2145b5d09ed8a24df1fc337dad5c3c90c1b8a), [`4f87827`](https://github.com/PostHog/posthog-js/commit/4f87827dda9c102a6deded986f2afd9fdddfb2e5), [`280832b`](https://github.com/PostHog/posthog-js/commit/280832b50b4c058e010436c4aab861cb143577c1)]:
  - posthog-js@1.374.4
  - @posthog/react@1.9.1
  - @posthog/core@1.29.7
  - posthog-node@5.34.9

## 0.4.58

### Patch Changes

- Updated dependencies [[`12ef3f6`](https://github.com/PostHog/posthog-js/commit/12ef3f63d18831b8ceffe7e81cea07d0c8a392a7)]:
  - posthog-node@5.34.8
  - posthog-js@1.374.3

## 0.4.57

### Patch Changes

- Updated dependencies [[`557b893`](https://github.com/PostHog/posthog-js/commit/557b8934aa0b990184e0376fb1fc28433ad336c6), [`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - posthog-js@1.374.3
  - @posthog/core@1.29.6
  - posthog-node@5.34.7

## 0.4.56

### Patch Changes

- Updated dependencies [[`e119eec`](https://github.com/PostHog/posthog-js/commit/e119eec0e4eaa3d6501d87cb745f25bbf247dcf7)]:
  - posthog-node@5.34.6

## 0.4.55

### Patch Changes

- Updated dependencies [[`df91995`](https://github.com/PostHog/posthog-js/commit/df919950f298741980ed302828736cbf6785b1eb)]:
  - posthog-js@1.374.2
  - @posthog/core@1.29.5
  - posthog-node@5.34.5

## 0.4.54

### Patch Changes

- Updated dependencies [[`07a0f5f`](https://github.com/PostHog/posthog-js/commit/07a0f5f7a25f9867047dd6c633b881f45caef72c)]:
  - posthog-js@1.374.1
  - @posthog/core@1.29.4
  - posthog-node@5.34.4

## 0.4.53

### Patch Changes

- Updated dependencies [[`3c0a09f`](https://github.com/PostHog/posthog-js/commit/3c0a09f05ab768b94b5518a3109e44a5c9f33c70), [`594ea11`](https://github.com/PostHog/posthog-js/commit/594ea1146045d49080f6dfd951b037c13278e975)]:
  - posthog-js@1.374.0
  - @posthog/core@1.29.3
  - posthog-node@5.34.3

## 0.4.52

### Patch Changes

- Updated dependencies [[`221973e`](https://github.com/PostHog/posthog-js/commit/221973e4a2a50196ffb5c45c468f3de812ed82cf)]:
  - posthog-js@1.373.5
  - @posthog/core@1.29.2
  - posthog-node@5.34.2

## 0.4.51

### Patch Changes

- [#3549](https://github.com/PostHog/posthog-js/pull/3549) [`77ee9df`](https://github.com/PostHog/posthog-js/commit/77ee9df6a36dcc968516d1698d830b8368cf64ab) Thanks [@brandonhines-mialabs](https://github.com/brandonhines-mialabs)! - Fix `@posthog/next/pages` default export condition to resolve to the client barrel (`pages.client.js`) instead of the server barrel (`pages.js`), matching the behavior of the root `"."` export. This prevents bundlers that don't match a more specific condition from pulling in `server-only` and `posthog-node` unnecessarily.
  (2026-05-14)

## 0.4.50

### Patch Changes

- [#3608](https://github.com/PostHog/posthog-js/pull/3608) [`afb0ae8`](https://github.com/PostHog/posthog-js/commit/afb0ae8f1f8ddb901bc0963ca4d567f0ebf4353d) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix Next.js pageview tracking to send absolute current URLs
  (2026-05-13)

## 0.4.49

### Patch Changes

- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1
  - posthog-js@1.373.4
  - posthog-node@5.34.1

## 0.4.48

### Patch Changes

- [#3599](https://github.com/PostHog/posthog-js/pull/3599) [`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Expose UUID and cookie helpers from `@posthog/core` and `posthog-node` for users managing distinct_id outside the browser SDK (e.g. Lambda functions handing out cross-domain redirects). The helpers were already implemented in `@posthog/next` — this change lifts them to core so all SDKs can re-use them. `@posthog/next` now re-exports the same surface from `@posthog/core` to keep existing consumers working without churn. Closes #2143.
  (2026-05-12)
- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0
  - posthog-node@5.34.0
  - posthog-js@1.373.3

## 0.4.47

### Patch Changes

- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - posthog-js@1.373.2
  - @posthog/core@1.28.7
  - posthog-node@5.33.7

## 0.4.46

### Patch Changes

- Updated dependencies [[`7d027bc`](https://github.com/PostHog/posthog-js/commit/7d027bcfef3f0ffa47bdb31cd41f07784c2f2e7c)]:
  - posthog-js@1.373.1
  - @posthog/core@1.28.6
  - posthog-node@5.33.6

## 0.4.45

### Patch Changes

- Updated dependencies [[`4c0c7d9`](https://github.com/PostHog/posthog-js/commit/4c0c7d9f48e6f4f5301f8208285191f62dc8407a), [`3511848`](https://github.com/PostHog/posthog-js/commit/3511848fd03bd77b117dccc6f06237a06d38d618), [`0a835fa`](https://github.com/PostHog/posthog-js/commit/0a835fa1d5db988d508aa023240ab5b4b50f0969)]:
  - posthog-js@1.373.0
  - @posthog/core@1.28.5
  - posthog-node@5.33.5

## 0.4.44

### Patch Changes

- Updated dependencies [[`d120042`](https://github.com/PostHog/posthog-js/commit/d12004237985bc552423e31e75bb0fa42d0921ca), [`94a5ba0`](https://github.com/PostHog/posthog-js/commit/94a5ba0cf6d3a0f943517a126a59f52baa77f2fe)]:
  - posthog-js@1.372.10
  - @posthog/core@1.28.4
  - posthog-node@5.33.4

## 0.4.43

### Patch Changes

- [#3543](https://github.com/PostHog/posthog-js/pull/3543) [`ece3097`](https://github.com/PostHog/posthog-js/commit/ece3097bea5d2cfeeaff0c02bb61e6f58c188013) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Publish `@posthog/next` from the release workflow so npm catches up with the versions already recorded in the changelog.
  (2026-05-07)

## 0.4.42

### Patch Changes

- [#3533](https://github.com/PostHog/posthog-js/pull/3533) [`eb546b4`](https://github.com/PostHog/posthog-js/commit/eb546b48bcc08d6e702e2eb30c8ae1005ea00739) Thanks [@brandonhines-mialabs](https://github.com/brandonhines-mialabs)! - Fix `@posthog/next/pages` packaging so the documented Pages Router setup builds without a `server-only` import error.

  The `./pages` subpath previously had no per-runtime `exports` conditions, so any module importing from `@posthog/next/pages` (e.g. `pages/_app.tsx`) transitively pulled in `'server-only'` and `posthog-node`. Next.js rejects `'server-only'` from client modules before tree-shaking can drop the unused re-exports, breaking `next build`. The barrel is now split per runtime:
  - `browser` → `./dist/pages.client.js` — `PostHogProvider`, `PostHogPageView`
  - `edge-light` / `edge` / `worker` → `./dist/pages.edge.js` — `postHogMiddleware`, `PostHogPageView`, `DEFAULT_INGEST_PATH`
  - `react-server` / `default` → `./dist/pages.js` — full surface including `getServerSidePostHog` and `getPostHog`

  Existing imports (`from '@posthog/next/pages'`) keep working unchanged; the resolver picks the right barrel per runtime. (2026-05-06)

## 0.4.41

### Patch Changes

- Updated dependencies [[`026e09d`](https://github.com/PostHog/posthog-js/commit/026e09d3d540ce39c06e88cd39db6c08403e855d)]:
  - posthog-js@1.372.9
  - @posthog/core@1.28.3
  - posthog-node@5.33.3

## 0.4.40

### Patch Changes

- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2
  - posthog-node@5.33.2
  - posthog-js@1.372.8

## 0.4.39

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1
  - posthog-js@1.372.7
  - posthog-node@5.33.1

## 0.4.38

### Patch Changes

- Updated dependencies [[`f8bc02f`](https://github.com/PostHog/posthog-js/commit/f8bc02f946b51f27f55f97351ca8d81a1fa54e9d)]:
  - posthog-node@5.33.0

## 0.4.37

### Patch Changes

- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - posthog-js@1.372.6
  - @posthog/core@1.28.0
  - posthog-node@5.32.1

## 0.4.36

### Patch Changes

- Updated dependencies [[`70ba8f8`](https://github.com/PostHog/posthog-js/commit/70ba8f84649680a8c5e85b0deae00741075dc21b)]:
  - posthog-node@5.32.0

## 0.4.35

### Patch Changes

- Updated dependencies [[`974e4b2`](https://github.com/PostHog/posthog-js/commit/974e4b273d36399e9491c88eb0a95aa23bca69b3)]:
  - posthog-node@5.31.0

## 0.4.34

### Patch Changes

- Updated dependencies [[`c726aae`](https://github.com/PostHog/posthog-js/commit/c726aaea62483509469317870e6c3a3bedee3f18)]:
  - posthog-js@1.372.5
  - @posthog/core@1.27.9
  - posthog-node@5.30.8

## 0.4.33

### Patch Changes

- Updated dependencies [[`5a6b2a5`](https://github.com/PostHog/posthog-js/commit/5a6b2a55c015345909f93f744ebddd618e1fc85d)]:
  - posthog-js@1.372.4
  - @posthog/core@1.27.8
  - posthog-node@5.30.7

## 0.4.32

### Patch Changes

- Updated dependencies [[`5b8efc3`](https://github.com/PostHog/posthog-js/commit/5b8efc35d9acf77db2d6979ffa4b655b5f279721)]:
  - posthog-js@1.372.3
  - @posthog/core@1.27.7
  - posthog-node@5.30.6

## 0.4.31

### Patch Changes

- Updated dependencies [[`cba2570`](https://github.com/PostHog/posthog-js/commit/cba25700dca2e8d8e138ea6034bd42dc9d002596)]:
  - posthog-js@1.372.2
  - @posthog/core@1.27.6
  - posthog-node@5.30.5

## 0.4.30

### Patch Changes

- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5
  - posthog-js@1.372.1
  - posthog-node@5.30.4

## 0.4.29

### Patch Changes

- Updated dependencies [[`eaa1322`](https://github.com/PostHog/posthog-js/commit/eaa1322bcbf6606bb188f84ac64246a8cfb22256)]:
  - posthog-js@1.372.0
  - @posthog/core@1.27.4
  - posthog-node@5.30.3

## 0.4.28

### Patch Changes

- Updated dependencies [[`3c4fc1e`](https://github.com/PostHog/posthog-js/commit/3c4fc1e70f3f2394fbdd141efda44bdbddbb9062)]:
  - posthog-js@1.371.4
  - @posthog/core@1.27.3
  - posthog-node@5.30.2

## 0.4.27

### Patch Changes

- [#3428](https://github.com/PostHog/posthog-js/pull/3428) [`afc7655`](https://github.com/PostHog/posthog-js/commit/afc76553ae9de5973fc7d59738342bbb491dfb27) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix native ESM module resolution in `@posthog/next` so it can be imported from Vitest and other Node ESM environments.
  (2026-04-24)
- Updated dependencies [[`61cf83e`](https://github.com/PostHog/posthog-js/commit/61cf83efbd0dd846ace9281b001daa0d633fcd8c), [`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - posthog-js@1.371.3
  - @posthog/core@1.27.2
  - posthog-node@5.30.1

## 0.4.26

### Patch Changes

- Updated dependencies [[`eadbcd7`](https://github.com/PostHog/posthog-js/commit/eadbcd7b15e48e6d04f7cac487df25db2f73e9a7)]:
  - posthog-node@5.30.0

## 0.4.25

### Patch Changes

- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - posthog-js@1.371.2
  - @posthog/core@1.27.1
  - posthog-node@5.29.7

## 0.4.24

### Patch Changes

- Updated dependencies [[`2da17e8`](https://github.com/PostHog/posthog-js/commit/2da17e8c94b2705cb5852a9fe993925bf1e24b55)]:
  - posthog-js@1.371.1

## 0.4.23

### Patch Changes

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - posthog-js@1.371.0
  - @posthog/core@1.27.0
  - posthog-node@5.29.6

## 0.4.22

### Patch Changes

- Updated dependencies [[`6f19ce8`](https://github.com/PostHog/posthog-js/commit/6f19ce8fed80f81e75552c5725b648e5f2e53634)]:
  - posthog-js@1.370.1

## 0.4.21

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - posthog-js@1.370.0
  - @posthog/core@1.26.0
  - posthog-node@5.29.5

## 0.4.20

### Patch Changes

- Updated dependencies [[`b26c57c`](https://github.com/PostHog/posthog-js/commit/b26c57c31574c6e2fddcf6a98551421fe90b559d)]:
  - posthog-node@5.29.4

## 0.4.19

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)
- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3
  - posthog-node@5.29.3
  - posthog-js@1.369.5

## 0.4.18

### Patch Changes

- Updated dependencies [[`d61bce1`](https://github.com/PostHog/posthog-js/commit/d61bce11b4bd3abe95bcc76960bde585945a7edc)]:
  - posthog-js@1.369.4

## 0.4.17

### Patch Changes

- Updated dependencies [[`ea08727`](https://github.com/PostHog/posthog-js/commit/ea087272bbe210e5610c9271aa1194776e927353), [`3d8b2e2`](https://github.com/PostHog/posthog-js/commit/3d8b2e282927d0c09670b3f112c7dc159cebf059)]:
  - posthog-js@1.369.3

## 0.4.16

### Patch Changes

- Updated dependencies [[`4a65604`](https://github.com/PostHog/posthog-js/commit/4a65604775fe87c47e5fbdb5f03673f2481c26ea)]:
  - posthog-js@1.369.2

## 0.4.15

### Patch Changes

- Updated dependencies [[`85ae4d9`](https://github.com/PostHog/posthog-js/commit/85ae4d9e2bb4e3f487c9b27fc581ed38c1a82c99), [`00cd1ce`](https://github.com/PostHog/posthog-js/commit/00cd1cef1d2d8a02339997bd3156aa1e395bea40)]:
  - posthog-js@1.369.1

## 0.4.14

### Patch Changes

- [#3376](https://github.com/PostHog/posthog-js/pull/3376) [`e8548a5`](https://github.com/PostHog/posthog-js/commit/e8548a58dd4f574d825c5750624b074f51eeae27) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: pass bootstrap flags via React context so feature flag hooks return correct values during SSR
  (2026-04-15)

## 0.4.13

### Patch Changes

- Updated dependencies [[`eea5260`](https://github.com/PostHog/posthog-js/commit/eea5260bbd58fb8b2d7f0550bb03d741aaab376a), [`b1fd228`](https://github.com/PostHog/posthog-js/commit/b1fd228eab45dc688b769378afa96a0f74167fab)]:
  - posthog-js@1.369.0

## 0.4.12

### Patch Changes

- Updated dependencies [[`f1bea33`](https://github.com/PostHog/posthog-js/commit/f1bea33f64800c187f09a0989426ea0e73f43128)]:
  - posthog-js@1.368.2

## 0.4.11

### Patch Changes

- Updated dependencies [[`d7c71b1`](https://github.com/PostHog/posthog-js/commit/d7c71b1316720d972e41b63987ef57512d615ea7)]:
  - posthog-js@1.368.1

## 0.4.10

### Patch Changes

- Updated dependencies [[`3fcf5c4`](https://github.com/PostHog/posthog-js/commit/3fcf5c449b3fe10ce187d40ea03425de9f94e85f), [`f5fe0a8`](https://github.com/PostHog/posthog-js/commit/f5fe0a8b11457a33c02029162a43e4eb2d3cb2d9)]:
  - posthog-js@1.368.0

## 0.4.9

### Patch Changes

- Updated dependencies [[`353be9a`](https://github.com/PostHog/posthog-js/commit/353be9a878fe209a032f2d70376ece78ee67303c)]:
  - posthog-js@1.367.0

## 0.4.8

### Patch Changes

- Updated dependencies [[`575e354`](https://github.com/PostHog/posthog-js/commit/575e354d0040bd83ac698495a4f0a07dece83eb3)]:
  - posthog-js@1.366.2

## 0.4.7

### Patch Changes

- Updated dependencies [[`802bf39`](https://github.com/PostHog/posthog-js/commit/802bf3919304f66694788bf0cb93e457326ab44b)]:
  - posthog-js@1.366.1

## 0.4.6

### Patch Changes

- Updated dependencies [[`b599672`](https://github.com/PostHog/posthog-js/commit/b5996729b1d30fb99429c509e6a85ef8d7aca955)]:
  - posthog-js@1.366.0

## 0.4.5

### Patch Changes

- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2
  - posthog-node@5.29.2
  - posthog-js@1.365.5

## 0.4.4

### Patch Changes

- Updated dependencies [[`3939856`](https://github.com/PostHog/posthog-js/commit/3939856b917a3bad696cb7e5da73d4d50c3e0c53)]:
  - posthog-js@1.365.4

## 0.4.3

### Patch Changes

- Updated dependencies [[`dbdddca`](https://github.com/PostHog/posthog-js/commit/dbdddcad578adf282f620d2afcd5808600a9c287)]:
  - posthog-js@1.365.3

## 0.4.2

### Patch Changes

- Updated dependencies [[`c387f6d`](https://github.com/PostHog/posthog-js/commit/c387f6dc146c9c09640e471e66043ad832b0476e)]:
  - posthog-js@1.365.2

## 0.4.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1
  - posthog-js@1.365.1
  - posthog-node@5.29.1

## 0.4.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - posthog-js@1.365.0
  - @posthog/core@1.25.0
  - posthog-node@5.29.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`b25b689`](https://github.com/PostHog/posthog-js/commit/b25b68967f7e85317e2aacb8ecc4dc66a95095eb)]:
  - posthog-js@1.364.7

## 0.3.0

### Minor Changes

- [#3301](https://github.com/PostHog/posthog-js/pull/3301) [`bd4b0ac`](https://github.com/PostHog/posthog-js/commit/bd4b0acfb3b0d555fe25fc1af3860e778d2e08cb) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Read PostHog tracing headers (X-POSTHOG-SESSION-ID, X-POSTHOG-DISTINCT-ID, X-POSTHOG-WINDOW-ID) in getPostHog() and getServerSidePostHog()
  (2026-04-02)

### Patch Changes

- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5), [`68cd4e5`](https://github.com/PostHog/posthog-js/commit/68cd4e5f1133b95bcb87c382a0ae5f1bcb96903d)]:
  - @posthog/core@1.24.6
  - posthog-js@1.364.6
  - posthog-node@5.28.11

## 0.2.19

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371), [`c5feb5c`](https://github.com/PostHog/posthog-js/commit/c5feb5c35eefe0a459facc3b72752ab7d6696c1c), [`7b944fc`](https://github.com/PostHog/posthog-js/commit/7b944fc2a6099c0dfa4aa28f55872bd226b17b37)]:
  - @posthog/core@1.24.5
  - posthog-js@1.364.5
  - posthog-node@5.28.10

## 0.2.18

### Patch Changes

- Updated dependencies [[`2365df5`](https://github.com/PostHog/posthog-js/commit/2365df5c420fb88dccb74c85beeb058be92eb66e)]:
  - posthog-js@1.364.4

## 0.2.17

### Patch Changes

- Updated dependencies [[`bab5f3a`](https://github.com/PostHog/posthog-js/commit/bab5f3a0c061dc48c2b573136c03758a3ba3c301)]:
  - posthog-js@1.364.3

## 0.2.16

### Patch Changes

- Updated dependencies [[`341caaf`](https://github.com/PostHog/posthog-js/commit/341caaf627d752b35a3b9461a8b1f1fd532f306f), [`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - posthog-js@1.364.2
  - @posthog/core@1.24.4
  - posthog-node@5.28.9

## 0.2.15

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3
  - posthog-js@1.364.1
  - posthog-node@5.28.8

## 0.2.14

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40), [`00a5079`](https://github.com/PostHog/posthog-js/commit/00a50795a16e9274fc6b4ea642b4a5e270f07222)]:
  - posthog-js@1.364.0
  - @posthog/core@1.24.2
  - posthog-node@5.28.7

## 0.2.13

### Patch Changes

- Updated dependencies [[`32edaad`](https://github.com/PostHog/posthog-js/commit/32edaadd509e32a3a679142ccb704fd9e404d1a2)]:
  - posthog-js@1.363.6

## 0.2.12

### Patch Changes

- Updated dependencies [[`5784dca`](https://github.com/PostHog/posthog-js/commit/5784dcaeb71f7e67d9c9df28f116886a573d19df)]:
  - posthog-node@5.28.6

## 0.2.11

### Patch Changes

- Updated dependencies [[`c59dc90`](https://github.com/PostHog/posthog-js/commit/c59dc90e167f2e1dc3fc4e53d2d716f9dc5e3c70), [`ba08262`](https://github.com/PostHog/posthog-js/commit/ba08262a0bcf4ae1db3ef3bb841e0ad07002fbea)]:
  - posthog-js@1.363.5

## 0.2.10

### Patch Changes

- Updated dependencies [[`664a11b`](https://github.com/PostHog/posthog-js/commit/664a11b083cf0a92630676207abb52aeb6a7c1e9)]:
  - posthog-js@1.363.4

## 0.2.9

### Patch Changes

- Updated dependencies [[`42fbd41`](https://github.com/PostHog/posthog-js/commit/42fbd4190ac4c4ce850158407512d15fa2e590c8)]:
  - posthog-js@1.363.3

## 0.2.8

### Patch Changes

- Updated dependencies [[`e5ef520`](https://github.com/PostHog/posthog-js/commit/e5ef5201bf764aac11a765549f9561010d3b4329), [`1435ec8`](https://github.com/PostHog/posthog-js/commit/1435ec8bb64dd6ac8f5359630b7f01b051cc5fe6)]:
  - posthog-js@1.363.2

## 0.2.7

### Patch Changes

- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1
  - posthog-js@1.363.1
  - posthog-node@5.28.5

## 0.2.6

### Patch Changes

- Updated dependencies [[`7efa558`](https://github.com/PostHog/posthog-js/commit/7efa558fa0a5e3355d4f3c7974ec20b6a1b810b4), [`1acd6fd`](https://github.com/PostHog/posthog-js/commit/1acd6fdfaaa46da71ca15bba2916c3bb81c3e7ef)]:
  - posthog-js@1.363.0

## 0.2.5

### Patch Changes

- Updated dependencies [[`ff8a93e`](https://github.com/PostHog/posthog-js/commit/ff8a93e99bb9bab98d02074d84973430d279a29d), [`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - posthog-js@1.362.0
  - @posthog/core@1.24.0
  - posthog-node@5.28.4

## 0.2.4

### Patch Changes

- Updated dependencies [[`c265d62`](https://github.com/PostHog/posthog-js/commit/c265d6207c43986d0599ad2464df53e2b813f08c)]:
  - posthog-js@1.361.1

## 0.2.3

### Patch Changes

- Updated dependencies [[`bf4f078`](https://github.com/PostHog/posthog-js/commit/bf4f078096c506906afecb1dbe9fc31100900a0f), [`8773fdf`](https://github.com/PostHog/posthog-js/commit/8773fdfdb87980da3db1f141099577424b35153b), [`697e423`](https://github.com/PostHog/posthog-js/commit/697e4237ca945caa33b26f35872951ad0e7530d4), [`552c018`](https://github.com/PostHog/posthog-js/commit/552c01843b9ae1fbf8fdf1a2e98e0b7fdc37c851), [`e4a58d0`](https://github.com/PostHog/posthog-js/commit/e4a58d0a071c7605a69ae4492efd895cd50047bd), [`fe1fd7b`](https://github.com/PostHog/posthog-js/commit/fe1fd7b222b2ca51164e01fceca892628efac89c)]:
  - posthog-js@1.361.0
  - posthog-node@5.28.3

## 0.2.2

### Patch Changes

- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4
  - posthog-js@1.360.2
  - posthog-node@5.28.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3
  - posthog-js@1.360.1
  - posthog-node@5.28.1

## 0.2.0

### Minor Changes

- [#3215](https://github.com/PostHog/posthog-js/pull/3215) [`429b389`](https://github.com/PostHog/posthog-js/commit/429b389a1f9d7d094ed682db29ad0d20e2889764) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: rename `optOutByDefault` to `seedAnonymousCookie`

  Renamed to better express what the option does: to control whether the middleware seeds a cookie containing an anonymous identifier on first page load.

  Migration: replace `optOutByDefault: true` with `seedAnonymousCookie: false`. (2026-03-10)

## 0.1.1

### Patch Changes

- Updated dependencies [[`db089fd`](https://github.com/PostHog/posthog-js/commit/db089fd81f35a9c5e825c43853a870a17c916ce0), [`c5a37cb`](https://github.com/PostHog/posthog-js/commit/c5a37cbc248515ff5333f425ffa270136169d47f)]:
  - posthog-js@1.360.0

## 0.1.0

### Minor Changes

- [#3122](https://github.com/PostHog/posthog-js/pull/3122) [`706adb8`](https://github.com/PostHog/posthog-js/commit/706adb899ebe2139e2d68317e216bc1d2ff8af87) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Initial release of @posthog/next, a PostHog integration with Next.js
  (2026-03-06)

### Patch Changes

- Updated dependencies [[`2b0cd52`](https://github.com/PostHog/posthog-js/commit/2b0cd52bac03b50322c497eb1f2fd070e54c83b4)]:
  - posthog-js@1.359.1
