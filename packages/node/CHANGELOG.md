# posthog-node

## 6.15.0

### Minor Changes

- [#6411](https://github.com/PostHog/posthog-js/pull/6411) [`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30) Thanks [@haacked](https://github.com/haacked)! - Keep the properties a project's test-account filter reads on minimal `$feature_flag_called` events, from the keep list in `/flags` responses and local-evaluation definitions.
  (2026-12-30)

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/core@1.75.0

## 6.14.1

### Patch Changes

- [#6311](https://github.com/PostHog/posthog-js/pull/6311) [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31) Thanks [@Abitamim](https://github.com/Abitamim)! - Correctly classify Windows dependencies and application folders ending in `_node_modules` in Node.js exception stack traces.
  (2026-12-30)
- Updated dependencies [[`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d), [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31)]:
  - @posthog/core@1.74.9

## 6.14.0

### Minor Changes

- [#6356](https://github.com/PostHog/posthog-js/pull/6356) [`d255554`](https://github.com/PostHog/posthog-js/commit/d2555543aa0ed3ae27fc6ced8ea794ff737a72c5) Thanks [@https-shubhamsahu](https://github.com/https-shubhamsahu)! - Add `superProperties` and `superOptions` client options that set default properties and options for every event
  (2026-12-29)

- [#6404](https://github.com/PostHog/posthog-js/pull/6404) [`9254393`](https://github.com/PostHog/posthog-js/commit/9254393d01acd4f4d0aeac899c96ebaf3c1cab3b) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Load local evaluation flag definitions with workload identity instead of a stored secret key
  (2026-12-29)

### Patch Changes

- [#6391](https://github.com/PostHog/posthog-js/pull/6391) [`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a) Thanks [@Abhist17](https://github.com/Abhist17)! - Keep refilling the exception and session replay rate limits after the system clock moves backward
  (2026-12-29)
- Updated dependencies [[`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a)]:
  - @posthog/core@1.74.8

## 6.13.6

### Patch Changes

- [#6403](https://github.com/PostHog/posthog-js/pull/6403) [`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7) Thanks [@bujnovskyf](https://github.com/bujnovskyf)! - Recognize Claude, Perplexity and Mistral crawlers and user-triggered fetchers in bot detection.
  (2026-12-29)
- Updated dependencies [[`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7)]:
  - @posthog/core@1.74.7

## 6.13.5

### Patch Changes

- [#6349](https://github.com/PostHog/posthog-js/pull/6349) [`8a8ac18`](https://github.com/PostHog/posthog-js/commit/8a8ac1812adcb0c425c88077496e049c6e9c9122) Thanks [@andehen](https://github.com/andehen)! - Local evaluation again accepts a group key that is an object, such as a MongoDB `ObjectId`, and uses the text that a request sends for it. Since 6.4.0, flags that target groups were `false` for such a key, without a request to PostHog. A `BigInt` key now also counts as its text. Before, some reads with a `BigInt` key threw an error. Until you upgrade, pass the key as text, for example `id.toString()`.
  (2026-12-23)

## 6.13.4

### Patch Changes

- [#6293](https://github.com/PostHog/posthog-js/pull/6293) [`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16) Thanks [@ayannabansal](https://github.com/ayannabansal)! - Exceptions thrown from a file whose path contains a literal % sign keep their stack trace
  (2026-12-23)
- Updated dependencies [[`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16)]:
  - @posthog/core@1.74.3

## 6.13.3

### Patch Changes

- [#6234](https://github.com/PostHog/posthog-js/pull/6234) [`6e16e13`](https://github.com/PostHog/posthog-js/commit/6e16e1326fe8c6a2c364d2e72a67f586414ccc44) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop a flag definition cache provider call that never settles from halting flag polling, local evaluation or shutdown, and report malformed cached definitions instead of loading them.
  (2026-12-22)

## 6.13.2

### Patch Changes

- [#6014](https://github.com/PostHog/posthog-js/pull/6014) [`6da7641`](https://github.com/PostHog/posthog-js/commit/6da76411a61fa2e0e5c9f98ab89f6875f97328f6) Thanks [@haacked](https://github.com/haacked)! - Keep `$ip`, `$cookieless_mode`, `$raw_user_agent`, `$host`, `$timezone` and `$cookieless_extra` on minimal `$feature_flag_called` events, so cookieless ingestion no longer drops them and posthog-node keeps the visitor IP its framework integrations attach.
  (2026-12-21)

- [#6016](https://github.com/PostHog/posthog-js/pull/6016) [`f6d3194`](https://github.com/PostHog/posthog-js/commit/f6d3194f8668bbcddb2f9f3cdbf8c25f96dbda71) Thanks [@haacked](https://github.com/haacked)! - Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events from client SDKs, so a flag call that starts a session no longer blanks the session's initial device properties. Minimal events marked with `$is_server: true` drop `$current_url` and these device properties, because on a server they describe the backend request. posthog-node therefore strips them unless its `isServer` option is `false`. Minimal events from every SDK drop `$pathname`.
  (2026-12-21)
- Updated dependencies [[`6da7641`](https://github.com/PostHog/posthog-js/commit/6da76411a61fa2e0e5c9f98ab89f6875f97328f6), [`f6d3194`](https://github.com/PostHog/posthog-js/commit/f6d3194f8668bbcddb2f9f3cdbf8c25f96dbda71)]:
  - @posthog/core@1.74.1

## 6.13.1

### Patch Changes

- [#6262](https://github.com/PostHog/posthog-js/pull/6262) [`cf12456`](https://github.com/PostHog/posthog-js/commit/cf12456ecbf1c64406f775b64c478b74f68e0c98) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - `instrumentRequest` and `posthogHonoMiddleware`: when a request copies its distinct ID or session ID from an enclosing `withContext` and that context is aborted, a streamed response body stops attributing later events to the copied identity, as the NestJS interceptor already does.
  (2026-12-18)

## 6.13.0

### Minor Changes

- [#6238](https://github.com/PostHog/posthog-js/pull/6238) [`699453a`](https://github.com/PostHog/posthog-js/commit/699453af3fd2498a8db8e041204994d5bcc5e684) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Size `captureAi()` events against the limit PostHog names for the project, 12000000 bytes until it does, add `captureAiMaxEventBytes` to configure it, and send an AI event PostHog refuses as too large once more without its content.
  (2026-12-18)

### Patch Changes

- Updated dependencies [[`699453a`](https://github.com/PostHog/posthog-js/commit/699453af3fd2498a8db8e041204994d5bcc5e684)]:
  - @posthog/core@1.74.0

## 6.12.0

### Minor Changes

- [#6233](https://github.com/PostHog/posthog-js/pull/6233) [`aab077a`](https://github.com/PostHog/posthog-js/commit/aab077ac4fb17349b33547b37ea7f76c36f705af) Thanks [@marandaneto](https://github.com/marandaneto)! - `featureFlagsPollingInterval` now has a 5 second minimum: a lower or negative value is raised to 5000 ms, with a warning. A value above 2147483647 ms (about 24.8 days), the longest delay `setTimeout` supports, is lowered to it with a warning, because Node would otherwise run the timer after 1 ms. Set it to `0` or `null` to turn off automatic polling. Definitions still load at startup, and `reloadFeatureFlags()` still refreshes them. With polling off, the client logs a warning saying so, and if the first load fails, flag reads retry it no more than once every 5 seconds, doubling up to 60 seconds, until a load succeeds.

  **Breaking changes:**
  - `featureFlagsPollingInterval: 0` used to poll every 100 ms. It now turns automatic polling off. To keep polling, set an interval of at least `5000`.
  - A value from 1 to 4999 ms, or a negative value, used to poll every 100 to 4999 ms (values below 100 ms were raised to 100 ms). It now polls every 5000 ms and logs a warning. (2026-12-18)

## 6.11.0

### Minor Changes

- [#6003](https://github.com/PostHog/posthog-js/pull/6003) [`6fafdb6`](https://github.com/PostHog/posthog-js/commit/6fafdb6462ba7246b25fb06639997de8bd08b070) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Leave the query string out of `$current_url` in the Express and NestJS request context, as `$request_path` already does; pass any query parameters you need as event properties
  (2026-12-18)

## 6.10.3

### Patch Changes

- [#6253](https://github.com/PostHog/posthog-js/pull/6253) [`1589227`](https://github.com/PostHog/posthog-js/commit/1589227dc4f2a10145310c518744c32930b714fa) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Fix a throwing `posthog.on()` listener interrupting SDK calls such as `capture()` and skipping the remaining listeners
  (2026-12-17)
- Updated dependencies [[`1589227`](https://github.com/PostHog/posthog-js/commit/1589227dc4f2a10145310c518744c32930b714fa)]:
  - @posthog/core@1.73.8

## 6.10.2

### Patch Changes

- [#6251](https://github.com/PostHog/posthog-js/pull/6251) [`01bded6`](https://github.com/PostHog/posthog-js/commit/01bded6941fab1c29b813e4ec9810f23e02a7ca0) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Document that `enableFullAiCapture` also keeps media in spans from `@posthog/ai`'s OpenTelemetry span processor.
  (2026-12-17)

## 6.10.1

### Patch Changes

- [#6119](https://github.com/PostHog/posthog-js/pull/6119) [`7b3efa0`](https://github.com/PostHog/posthog-js/commit/7b3efa04499a48c7aaa9f28b3774d09b6513bf46) Thanks [@ayannabansal](https://github.com/ayannabansal)! - Local evaluation no longer polls more often than featureFlagsPollingInterval after a 401, 403 or 429 when that interval is above 60 seconds
  (2026-12-16)
- Updated dependencies [[`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb), [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3), [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3)]:
  - @posthog/core@1.73.5

## 6.10.0

### Minor Changes

- [#6002](https://github.com/PostHog/posthog-js/pull/6002) [`5b0292f`](https://github.com/PostHog/posthog-js/commit/5b0292fd87483c0b802007865c749e2403774289) Thanks [@jakesciotto](https://github.com/jakesciotto)! - Add `aiTraceSampleRate` and `POSTHOG_AI_TRACE_SAMPLE_RATE` to keep or drop whole AI traces by a hash of `$ai_trace_id`
  (2026-12-15)

## 6.9.2

### Patch Changes

- [#6085](https://github.com/PostHog/posthog-js/pull/6085) [`d0df8cb`](https://github.com/PostHog/posthog-js/commit/d0df8cbc4589b4c74d17b2d9e5e50ac22a958de8) Thanks [@Abhishek-B-R](https://github.com/Abhishek-B-R)! - Keep the exception when a stack frame's file name has a bare percent sign
  (2026-12-14)

## 6.9.1

### Patch Changes

- [#6125](https://github.com/PostHog/posthog-js/pull/6125) [`63b6b58`](https://github.com/PostHog/posthog-js/commit/63b6b5802853c6e16004ebb28ae440c1c0310c6b) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Send queued events, logs, metrics and spans for up to 5 seconds when a Node.js process exits on its own without calling `shutdown()`
  (2026-12-14)
- Updated dependencies [[`63b6b58`](https://github.com/PostHog/posthog-js/commit/63b6b5802853c6e16004ebb28ae440c1c0310c6b)]:
  - @posthog/core@1.73.2

## 6.9.0

### Minor Changes

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Send the debug IDs of Bun bundles and compiled executables with exceptions, so error tracking can use source maps uploaded with the PostHog CLI.
  (2026-12-10)

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - With `enableExceptionAutocapture`, capture the errors that `Bun.serve` handlers throw, with the request's properties. A `captureException` call for the same error in the app's `error` handler wins. An async `error` handler is waited for, for up to a minute, so a `captureException` call after an `await` wins too. The exception rate limiter applies, in buckets apart from those of process errors, so request errors never use up the buckets that process errors need. Request errors of every type also share one bucket: a burst of 99, then 100 every ten seconds. While clients for more than one project have exception autocapture on, these errors are not captured automatically.
  (2026-12-10)

### Patch Changes

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Keep the exception rate limiter's buckets in a `Map`, so an exception named `__proto__` counts like any other name and never reaches `Object.prototype`. A new `maxBuckets` option caps the keys with a bucket of their own, and posthog-node uses it, so exception names that come from requests can't grow memory: exceptions past the first 1000 types, or with a type longer than 200 characters, share one bucket.
  (2026-12-10)

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - When a visitor's consent cookie opts out, the exception `createReactRouterErrorHandler` captures for their request takes no property or option from the active context, `register()` or `registerOptions()`, and no trace or span ID from the active span, since any of those can identify the visitor.
  (2026-12-10)

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Parse stack frames after a multiline error message, so a line of the message, such as request input, is never read as a frame.
  (2026-12-10)
- Updated dependencies [[`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb), [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb), [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb)]:
  - @posthog/core@1.73.0

## 6.8.4

### Patch Changes

- [#5993](https://github.com/PostHog/posthog-js/pull/5993) [`d864878`](https://github.com/PostHog/posthog-js/commit/d8648783c559b32a87deba8f2a04b1642104d147) Thanks [@andehen](https://github.com/andehen)! - Local evaluation of version 1 flags reads dates as the flags service does: when the flag definitions name the project's timezone, a date without a UTC offset, in a filter or a person property, and a relative date filter are read in that timezone. Without a timezone, dates are read as before.
  (2026-12-09)

## 6.8.3

### Patch Changes

- [#6097](https://github.com/PostHog/posthog-js/pull/6097) [`16512d0`](https://github.com/PostHog/posthog-js/commit/16512d0680eeb43abb1d452aeb4c750c5751fa88) Thanks [@andehen](https://github.com/andehen)! - Local evaluation no longer evaluates a config version 2 flag whose boolean default is null, or whose `gt`, `gte`, `lt` or `lte` filter holds a string that is not a finite decimal number, such as `"abc"` or `"Infinity"`. Such a flag falls back to a remote request, or has no value with `onlyEvaluateLocally`.
  (2026-12-08)

## 6.8.2

### Patch Changes

- [#6079](https://github.com/PostHog/posthog-js/pull/6079) [`a3af580`](https://github.com/PostHog/posthog-js/commit/a3af58016af82b23acf4272507a11ae9f1119faa) Thanks [@marandaneto](https://github.com/marandaneto)! - Type-check apps that don't install `@types/express`. The Express helpers' types no longer import from `express`.
  (2026-12-07)

## 6.8.1

### Patch Changes

- [#6083](https://github.com/PostHog/posthog-js/pull/6083) [`9acf4e3`](https://github.com/PostHog/posthog-js/commit/9acf4e365f27ef0cbf7f36ae53a6fac6fbd916c8) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix minified Bun builds failing to resolve `@react-email/render` when it isn't installed.
  (2026-12-07)

## 6.8.0

### Minor Changes

- [#5916](https://github.com/PostHog/posthog-js/pull/5916) [`4656275`](https://github.com/PostHog/posthog-js/commit/4656275c8c15cfe22ce44890255eb0a0f2a996c6) Thanks [@andehen](https://github.com/andehen)! - Local evaluation requests flag definitions with `v=2` and evaluates flags in the newer configuration format locally; a flag it cannot evaluate falls back to a remote request, or has no value with `onlyEvaluateLocally`.
  (2026-12-07)

### Patch Changes

- [#5916](https://github.com/PostHog/posthog-js/pull/5916) [`4656275`](https://github.com/PostHog/posthog-js/commit/4656275c8c15cfe22ce44890255eb0a0f2a996c6) Thanks [@andehen](https://github.com/andehen)! - With a flag definition cache provider, a client that loads definitions from the cache that differ from the ones it fetched, such as those an older release wrote, drops its ETag, so its next request gets the whole definitions instead of `304`.
  (2026-12-07)

## 6.7.0

### Minor Changes

- [#5847](https://github.com/PostHog/posthog-js/pull/5847) [`cf34d63`](https://github.com/PostHog/posthog-js/commit/cf34d639878571e1f3d0fc422cba7c6cd710b2e0) Thanks [@Silthus](https://github.com/Silthus)! - Send one email to each of up to 100 recipients with `posthog.emails.batch()`. It sends them in one request, retries a failed request with the same idempotency keys like `emails.send()`, and returns what happened to each recipient.

  `emails.send()` now refuses an inherited or non-enumerable field its form does not take, such as `templateData` on a send with `templateKey`, as it does an own one. (2026-12-05)

## 6.6.0

### Minor Changes

- [#5694](https://github.com/PostHog/posthog-js/pull/5694) [`508feb4`](https://github.com/PostHog/posthog-js/commit/508feb4b5a4df2349294fdf3d212a7f0e07a5f91) Thanks [@Silthus](https://github.com/Silthus)! - Schedule an email up to 7 days ahead on PostHog Cloud with `scheduledAt` on `posthog.emails.send()`.
  (2026-12-04)

## 6.5.2

### Patch Changes

- [#5996](https://github.com/PostHog/posthog-js/pull/5996) [`04aa59f`](https://github.com/PostHog/posthog-js/commit/04aa59f5129532b7681b0d1548e20cec5e151bff) Thanks [@andehen](https://github.com/andehen)! - Local flag evaluation leaves regex filters with nested repetition, such as `(a+)+`, or with more repetition than the flags service compiles, such as `\w{210}`, to the flags service instead of matching them locally.
  (2026-12-04)

- [#5992](https://github.com/PostHog/posthog-js/pull/5992) [`942eaa4`](https://github.com/PostHog/posthog-js/commit/942eaa4e5e7e194e39eccd3695e2cccfe6e1e451) Thanks [@andehen](https://github.com/andehen)! - Local evaluation of config version 2 flags reads dates without a UTC offset and relative dates in the project's timezone, which the flag definitions name in `timezone`. When the definitions name no timezone that the runtime knows, a rule with such a date falls back to the server.
  (2026-12-04)
- Updated dependencies [[`04aa59f`](https://github.com/PostHog/posthog-js/commit/04aa59f5129532b7681b0d1548e20cec5e151bff)]:
  - @posthog/core@1.71.4

## 6.5.1

### Patch Changes

- [#6068](https://github.com/PostHog/posthog-js/pull/6068) [`2e33030`](https://github.com/PostHog/posthog-js/commit/2e330308eac06e93b8b74c14d11415f7a6db39bd) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep remote config flag keys within a single URL path segment.
  (2026-12-04)

## 6.5.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

## 6.4.2

### Patch Changes

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Send a capture v1 request body uncompressed when compressing it takes longer than the request timeout, instead of waiting on the compressor
  (2026-12-03)
- Updated dependencies [[`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e), [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e)]:
  - @posthog/core@1.71.0

## 6.4.1

### Patch Changes

- [#6041](https://github.com/PostHog/posthog-js/pull/6041) [`755fe4c`](https://github.com/PostHog/posthog-js/commit/755fe4cffc34197425a2a6bff59ce4922608472c) Thanks [@shuaiyafei](https://github.com/shuaiyafei)! - Respect http-errors status codes in the NestJS interceptor.
  (2026-12-03)

## 6.4.0

### Minor Changes

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `personPropertyKeysKnownAbsent` and `groupPropertyKeysKnownAbsent` flag evaluation options, so local evaluation can resolve `is_not_set` and negated filters without a `/flags` request.
  (2026-12-03)

- [#6012](https://github.com/PostHog/posthog-js/pull/6012) [`dba0fad`](https://github.com/PostHog/posthog-js/commit/dba0fadd1cc53440d037b55ce0158b5d8b5f79a2) Thanks [@mayteio](https://github.com/mayteio)! - Add `headers` and `tags` options to `posthog.emails.send` for emails sent with `templateKey`.
  (2026-12-03)

### Patch Changes

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip each group condition without a usable group key instead of returning `false` for the whole group flag, so a person condition in a group flag still matches. A group flag with a holdout above 0% and no usable group key now falls back to `/flags` instead of resolving locally.
  (2026-12-03)

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Read a group filter of another group type from that group type's properties and known-absent keys in local flag evaluation, and treat a group filter without `group_type_index` in a person condition as unsupported, as the flags service does.
  (2026-12-03)

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Read person properties for person filters and person cohort leaves in group conditions during local flag evaluation, as `/flags` does, instead of the group's properties. A person condition in a group flag now also buckets by the distinct id (or `$device_id` for device bucketing) instead of the group key, as `/flags` does, so people in a partial rollout can move in or out of it.
  (2026-12-03)

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat an empty, null, boolean, array, object or non-finite number group key as no group key in local flag evaluation, so its group conditions don't match.
  (2026-12-03)

- [#6030](https://github.com/PostHog/posthog-js/pull/6030) [`b194f6e`](https://github.com/PostHog/posthog-js/commit/b194f6ea78f24d3577e5631bc1049192f6379fe2) Thanks [@Silthus](https://github.com/Silthus)! - Deprecate the `category` option of `posthog.emails.send()`. Code-sent emails are staying strictly transactional, and the server feature flag for categories on code sends is off. A send that sets `category` is now refused with `invalid_form` before any request and never sends the field; send marketing email through a PostHog workflow. Sends without `category` are unchanged.
  (2026-12-03)
- Updated dependencies [[`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252)]:
  - @posthog/core@1.70.0

## 6.3.0

### Minor Changes

- [#5638](https://github.com/PostHog/posthog-js/pull/5638) [`0114ec5`](https://github.com/PostHog/posthog-js/commit/0114ec5587a340f69a2983f8895d6d0ddeec3767) Thanks [@Silthus](https://github.com/Silthus)! - Add an optional `category` option to `posthog.emails.send()` code sends: the key of one of the project's message categories, such as `newsletter`.
  (2026-12-02)

- [#5997](https://github.com/PostHog/posthog-js/pull/5997) [`a34bb77`](https://github.com/PostHog/posthog-js/commit/a34bb772497302ee09a36d9f476a12461e6601c2) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Send an AI event captured with `captureAi()` whose properties are over the size limit without its heavy properties (`$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`, `$ai_output_state`, `$ai_tools`) instead of dropping it. The event gets `$ai_content_removal_reason` and `$ai_event_bytes_before_removal`, and a warning names it and its sizes. An event still over the limit is dropped as before.
  (2026-12-02)

## 6.2.3

### Patch Changes

- [#6006](https://github.com/PostHog/posthog-js/pull/6006) [`921cbf8`](https://github.com/PostHog/posthog-js/commit/921cbf879aa3b4c62fa4bd17784d806bc8e0e7ee) Thanks [@mayteio](https://github.com/mayteio)! - Document `posthog.emails` retries, idempotency key retention, `appHost`, and the version each email option needs in the SDK reference.
  (2026-12-01)

## 6.2.2

### Patch Changes

- [#5904](https://github.com/PostHog/posthog-js/pull/5904) [`59c4b32`](https://github.com/PostHog/posthog-js/commit/59c4b32c73996ce5c428b1a01283244c944e4699) Thanks [@andehen](https://github.com/andehen)! - Local evaluation reads each flag definition with the evaluator of its config version. Definitions in the current format are evaluated as before, and the definitions request is unchanged.
  (2026-12-01)
- Updated dependencies [[`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59)]:
  - @posthog/core@1.69.7

## 6.2.1

### Patch Changes

- [#5846](https://github.com/PostHog/posthog-js/pull/5846) [`d65dde7`](https://github.com/PostHog/posthog-js/commit/d65dde750ee315a1b36dcd954b8f82f4824e53c0) Thanks [@posthog](https://github.com/apps/posthog)! - Stamp `$release_id` from `POSTHOG_RELEASE_ID` on every event, not just exceptions
  (2026-11-30)
- Updated dependencies [[`d65dde7`](https://github.com/PostHog/posthog-js/commit/d65dde750ee315a1b36dcd954b8f82f4824e53c0)]:
  - @posthog/core@1.69.3

## 6.2.0

### Minor Changes

- [#5875](https://github.com/PostHog/posthog-js/pull/5875) [`53a87b0`](https://github.com/PostHog/posthog-js/commit/53a87b09a3ccce9090e7b366d349fdab5706c729) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop bundling `@react-email/render` into apps that don't send React emails.

  **Breaking for bundled apps that send `react` emails:** if you bundle your app (for example for Cloudflare Workers, Convex, or Vercel Edge) and `@react-email/render` isn't available in `node_modules` at runtime, `emails.send({ react })` now returns a `missing_react_renderer` error and doesn't send the email. Pass the renderer to the client to keep sending: `new PostHog(key, { reactEmailRenderer: await import('@react-email/render') })`. Plain Node apps with `@react-email/render` installed are unaffected. (2026-11-26)

## 6.1.1

### Patch Changes

- [#5840](https://github.com/PostHog/posthog-js/pull/5840) [`11a927d`](https://github.com/PostHog/posthog-js/commit/11a927daeef9260566d58d05fe80a5a2bb889524) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Local evaluation treats a filter type it can't evaluate, such as a cohort's `person_metadata` filter on first seen, as inconclusive instead of matching it against a person property with the same key. A later condition can still decide the flag, and otherwise it falls back to `/flags`
  (2026-11-26)

## 6.1.0

### Minor Changes

- [`02cd844`](https://github.com/PostHog/posthog-js/commit/02cd8447ca7c23f8536eacab2ad33150f139ad5b) Thanks [@srednoff888-art](https://github.com/srednoff888-art)! - Local evaluation supports early-access feature enrollment. For a flag with `feature_enrollment`, the person property `$feature_enrollment/<flag key>` decides the flag before holdouts and release conditions: `true` or `"true"` is enrolled, any other value is opted out, and without it the flag falls back to `/flags`
  (2026-11-25)

- [#5818](https://github.com/PostHog/posthog-js/pull/5818) [`771b556`](https://github.com/PostHog/posthog-js/commit/771b556c8e6c2fdf84c151db44bbf67b7184e6ec) Thanks [@NikitaKurpas](https://github.com/NikitaKurpas)! - feat: `getRemoteConfigPayload` resolves `undefined` instead of returning an error response body or throwing on an empty body, and emits a new `RemoteConfigPayloadError` with the `statusCode` and `flagKey` on the client's `error` event for a failed response.
  (2026-11-25)

- [#5866](https://github.com/PostHog/posthog-js/pull/5866) [`06692d2`](https://github.com/PostHog/posthog-js/commit/06692d28a5c09687b04e5b5b6ad8bdd46f10dae2) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - feat: add experimental `createReactRouterErrorHandler` to capture React Router server errors with the request's person, session and page URL. Linking page loads to the browser session reads the posthog-js cookie, which needs `readPostHogCookie: true`.
  (2026-11-25)

## 6.0.6

### Patch Changes

- [#5816](https://github.com/PostHog/posthog-js/pull/5816) [`ffdb355`](https://github.com/PostHog/posthog-js/commit/ffdb355c4534faec8e3b207a6b1efdd900f38e59) Thanks [@NikitaKurpas](https://github.com/NikitaKurpas)! - Document that `isLocalEvaluationReady()` and `waitForLocalEvaluationReady()` require at least one loaded flag; use the `localEvaluationFlagsLoaded` event to observe empty loads.
  (2026-11-23)

## 6.0.5

### Patch Changes

- [#5817](https://github.com/PostHog/posthog-js/pull/5817) [`4ae28af`](https://github.com/PostHog/posthog-js/commit/4ae28afef2bba9eba01c80104572aa03e7f1970b) Thanks [@NikitaKurpas](https://github.com/NikitaKurpas)! - fix: keep falsy payloads (`0`, `false`, `""`) for locally evaluated flags in `evaluateFlags` and `getAllFlagsAndPayloads`
  (2026-11-19)

## 6.0.4

### Patch Changes

- [#5782](https://github.com/PostHog/posthog-js/pull/5782) [`13f08ee`](https://github.com/PostHog/posthog-js/commit/13f08eef5768c944588504fe221ac5d4fd83d0ee) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Send transactional email requests to `/api/messaging/` instead of the `/api/projects/@current/` alias, which PostHog is removing. Needs PostHog Cloud, or a self-hosted PostHog from 2026-11-18 or later. Older self-hosted versions answer these calls with a 404.
  (2026-11-18)

## 6.0.3

### Patch Changes

- [#5747](https://github.com/PostHog/posthog-js/pull/5747) [`59d9656`](https://github.com/PostHog/posthog-js/commit/59d96564102246bcc1b5ebdb36fd54091fb7ffdc) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop null-valued custom exception properties after `beforeSend` without undoing redaction or changing array positions.
  (2026-11-18)

- [#5747](https://github.com/PostHog/posthog-js/pull/5747) [`59d9656`](https://github.com/PostHog/posthog-js/commit/59d96564102246bcc1b5ebdb36fd54091fb7ffdc) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve falsy JSON payloads in feature flag snapshots from legacy flag responses.
  (2026-11-18)
- Updated dependencies [[`3000ae0`](https://github.com/PostHog/posthog-js/commit/3000ae0f01bad0e01b34b110f1f66dd43361a32c), [`59d9656`](https://github.com/PostHog/posthog-js/commit/59d96564102246bcc1b5ebdb36fd54091fb7ffdc)]:
  - @posthog/core@1.69.1

## 6.0.2

### Patch Changes

- [#5776](https://github.com/PostHog/posthog-js/pull/5776) [`4495a66`](https://github.com/PostHog/posthog-js/commit/4495a6658501de3aa6b7e7a2d37500bb965c40e4) Thanks [@gewenyu99](https://github.com/gewenyu99)! - Accept the 5.x option names `before_send`, `custom_blocked_useragents`, `disable_capture_url_hashes`, and `__preview_capture_bot_pageviews` again as deprecated aliases. Each one maps to its camelCase name and logs one deprecation error per process. When both names are set, the camelCase one wins. In 6.0.0 the old names were ignored without a warning, so a `before_send` hook stopped running.
  (2026-11-17)

## 6.0.1

### Patch Changes

- [#5775](https://github.com/PostHog/posthog-js/pull/5775) [`a410583`](https://github.com/PostHog/posthog-js/commit/a41058375e0bf01a9c2b131ffd43492c5aef8b3e) Thanks [@gewenyu99](https://github.com/gewenyu99)! - Add the missing commas to the `captureImmediate` and `identify` doc comment examples, so the examples parse when you copy them.
  (2026-11-17)

## 6.0.0

### Major Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Remove `enterContext()`; use `withContext()` to scope async context to a callback.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Use camelCase SDK configuration names and typed boolean event options with support for additional JSON-valued options.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - `captureException()` and `captureExceptionImmediate()` take an options object (`distinctId`, `properties`, `options`, `uuid`, `flags`, `level`). The old positional form still works in posthog-node 6.x.x and logs a deprecation error once per method. `level` is read case-insensitively, with the same aliases as posthog-python (`critical` → `fatal`, `warn` → `warning`). An unknown level keeps `error`.
  `registerOptions()` and `unregisterOptions()` return a promise, and `prepareEventMessage()` returns a flat message with top-level `options`, `uuid`, `timestamp` and `disableGeoip`. (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Generated event uuids and personless distinct ids take their random bits from `crypto.getRandomValues` instead of `Math.random`.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - A personal API key (`phx_...`) passed as the project API key now disables the client, like a missing key, and either case logs one error that never includes the key.
  Debug mode logs event names, uuids and counts instead of whole events, and a `before_send` function that throws is logged with the error's type instead of its message. In debug mode, a capture error can still include the server or proxy response text.
  A new client option, `captureTracingHeaders` (default `true`), controls whether the Express and NestJS integrations read the `X-POSTHOG-DISTINCT-ID` and `X-POSTHOG-SESSION-ID` request headers into the request context. (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Analytics and AI events are batched and sent on separate lanes, in batches of about 5 MiB at most, and events that fail with a network error are kept and retried on the next flush. `flush()` no longer rejects on delivery failures (they arrive through the `'error'` event), and `maxQueueSize` now applies to analytics events only.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Values set on the event, in context or with `register()` / the new `registerOptions()` now win over the values the SDK adds (`$is_server`, `$geoip_disable`, feature flag properties, trace ids), and `before_send` sees and can change all of them. Context and registered properties and options, including the new context `options`, also reach identify, alias and group identify events, but they do not set `process_person_profile` on `$identify`, `$create_alias`, `$merge_dangerously`, `$groupidentify`, `$set` or `$set_once` events whose distinct id the SDK did not generate, which default to `true` unless the call sets it.
  An empty or whitespace distinct id counts as missing, and `$groupidentify` without a distinct id uses the context id, then `$<type>_<key>`.
  `$geoip_disable` and `$groups` are filled before `before_send`, so a hook that changes the message's `disableGeoip` or `groups` field has no effect: edit the properties instead.
  Reserved exception properties such as `$exception_level` passed in `captureException()` properties are now ignored, so the SDK's value is sent. (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Every capture call takes a per-event `options` map that is sent to capture unchanged (the SDK no longer converts option values). Legacy option properties still work, but an option overrides its legacy property. Use options.
  A `$session_id` or `$window_id` that is not a string is dropped with a warning.
  Capture drops an event whose option value it cannot read, such as `cookieless_mode: [1, 2, 3]`, and the SDK reports it through `'error'` with `details: 'invalid_options'`. (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Events send `$lib` and `$lib_version` in their properties: a `$lib` set on the event, in context or with `register()` wins over the SDK's own pair, and `before_send` can change or remove them.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Capture follows only same-origin 307 and 308 redirects. Invalid event uuids are replaced with a warning, and dropped duplicate copies are reported.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Capture retries only 404, 408, 429, 500, 502, 503, 504 and network errors, waiting 100 ms doubled per retry with jitter (at most 30 s, at least `Retry-After`).
  Adds `captureMaxRetries`, `captureCompression`, `captureAiCompression`, `captureAiMaxQueueSize` and `captureAiRequestTimeoutMs`. (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Capture always uses capture v1: `POSTHOG_CAPTURE_MODE` is no longer read, `captureAi` sends to `/i/v1/ai/events`, and `CaptureV1Error` is now `CaptureError`.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Send events only through capture v1, with AI events on their own lane. See the posthog-node 6.0.0 migration guide.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - An event whose name is missing, empty or not a string, or whose name, distinct id, session id or window id is not well-formed Unicode (a lone surrogate), is dropped before sending and reported through the `'error'` event, instead of being sent and failing at capture (an object name was sent as `"[object Object]"`). Lone surrogates in property strings are replaced with U+FFFD, so one bad character no longer fails the whole request.
  An unparseable event timestamp is still replaced with the current time, and now logs a warning that never includes the value. (2026-11-17)

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Export the table of per-event options and the event properties posthog-node 5.x.x reads instead, so posthog-node, `@posthog/ai` and `@posthog/mcp` share one copy.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - A 2xx capture response whose JSON body has no `results` field now fails the whole batch and reports it through the `'error'` event, like a body that is not JSON or has a `results` value that is not an object. The batch is not resent. A response with an empty `results` object still means every event was delivered.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - An event whose `before_send` hook leaves `distinctId` missing, `null` or not a string is now dropped before sending and reported through the `'error'` event as a local drop (`details: 'invalid event'`). Before, the SDK sent the value as text, or sent `""` when the hook removed it. A caller's non-string `distinctId` is now turned into a string before `before_send` runs, so a hook that leaves it alone still sends it. A hook that sets `distinctId` to `""` still sends it, and capture drops that event and reports it.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - A `before_send` hook that throws is now logged with `console.error` even when `debug` is off, so the dropped event is never silent. The line still names only the event and the error's type.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - An event with a property value that throws when the SDK reads or serializes it, such as a getter or a `toJSON` method that throws, is now dropped alone and reported through the `'error'` event as a local drop (`details: 'unserializable event'`). This covers the call's properties, the copy made for `before_send`, and serialization, on the analytics and AI lanes. In posthog-node 5.x.x, a value that threw while the client read the call's properties printed the raw error with `console.error`, and one that threw during serialization failed the whole batch and emitted the raw error on `'error'`. With no `'error'` listener, the SDK logs one line with the count and reason only.
  (2026-11-17)
- Updated dependencies [[`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff)]:
  - @posthog/core@1.69.0

## 5.74.0

### Minor Changes

- [#5693](https://github.com/PostHog/posthog-js/pull/5693) [`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat failed flag evaluations as unavailable: Node `getFeatureFlag()`/`isFeatureEnabled()` return `undefined`, `getAllFlags()` omits failed keys, and no failed values or payloads are exposed.
  (2026-11-15)

### Patch Changes

- Updated dependencies [[`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a)]:
  - @posthog/core@1.68.0

## 5.73.1

### Patch Changes

- [#5676](https://github.com/PostHog/posthog-js/pull/5676) [`e8e850a`](https://github.com/PostHog/posthog-js/commit/e8e850af9ffbb8eb57cd3f86eed8fc379c90180a) Thanks [@DanielVisca](https://github.com/DanielVisca)! - fix(node): `shutdown()` now also sends logs captured while its logs flush was in flight, instead of dropping them
  (2026-11-14)

## 5.73.0

### Minor Changes

- [#5538](https://github.com/PostHog/posthog-js/pull/5538) [`db28c59`](https://github.com/PostHog/posthog-js/commit/db28c5989d37aa27cb384e2e8a01a8c10fb74e87) Thanks [@andehen](https://github.com/andehen)! - Send `$experiment_exposure` for config version 2 experiment splits, and send the reason code and rule attribution on `$feature_flag_called` for config version 2 flags in place of `$feature_flag_reason`.
  (2026-11-13)

- [#5538](https://github.com/PostHog/posthog-js/pull/5538) [`db28c59`](https://github.com/PostHog/posthog-js/commit/db28c5989d37aa27cb384e2e8a01a8c10fb74e87) Thanks [@andehen](https://github.com/andehen)! - Request `/flags/?v=4` instead of `/flags/?v=2` and read its typed flag records. For a well-formed response, flag getters and `$feature_flag_called` events return the same values as before. A PostHog server that does not serve `v=4` answers as it does for `v=2`, and that response is read as before.

  A flag record with a field of the wrong JSON type, such as a string `metadata.version`, now reads as disabled: flag getters return `false` and it has no payload. Other flags in the same response are not affected. This applies to both response versions, so tests that mock `/flags` may need to match the new URL and send correctly typed fields. (2026-11-13)

### Patch Changes

- Updated dependencies [[`db28c59`](https://github.com/PostHog/posthog-js/commit/db28c5989d37aa27cb384e2e8a01a8c10fb74e87)]:
  - @posthog/core@1.67.3

## 5.72.0

### Minor Changes

- [#5514](https://github.com/PostHog/posthog-js/pull/5514) [`4a2cbe7`](https://github.com/PostHog/posthog-js/commit/4a2cbe7d8344a3acbe613cce68be217e84df1a55) Thanks [@Silthus](https://github.com/Silthus)! - Send cc, bcc and attachments with email from code. The SDK uploads each file PostHog doesn't have yet, then sends the email with the files' hashes. An email carries at most 10 files and 40 MB after Base64 encoding, about 29 MB of files.
  (2026-11-13)

## 5.71.0

### Minor Changes

- [#5630](https://github.com/PostHog/posthog-js/pull/5630) [`2877954`](https://github.com/PostHog/posthog-js/commit/287795495f5c7be2462c02714338ac0ddf964b1c) Thanks [@Silthus](https://github.com/Silthus)! - A send with `templateKey` now takes `tracking` and `sensitive`.

  `tracking` chooses what PostHog tracks for the email. `tracking: true` turns on opens, clicks and engagement events. `tracking: false` turns them all off. An object such as `{ clicks: true }` or `{ engagement: false }` turns each kind on or off, and a key you leave out keeps its default. Without it, PostHog counts opens, captures engagement events, and counts clicks only when the email isn't sensitive.

  `sensitive` marks an email that carries login links, reset tokens or codes. A sensitive email keeps its links as they are unless `tracking` turns clicks on, leaves its subject off engagement events, and keeps its content out of PostHog's logs. Without it, a send whose `templateKey` matches a template saved in PostHog follows that template's setting, and any other send is sensitive. PostHog refuses `sensitive: false` when the matching template is sensitive. A send that sets neither option works exactly as before.

  `captureEngagement` is deprecated in favor of `tracking: { engagement: false }`. It keeps working, but PostHog refuses a send that sets both.

  `tracking` and `sensitive` need PostHog's API support, which is rolling out. Until it reaches your PostHog instance, PostHog refuses a send that sets either one. (2026-11-12)

## 5.70.0

### Minor Changes

- [#5511](https://github.com/PostHog/posthog-js/pull/5511) [`b64482a`](https://github.com/PostHog/posthog-js/commit/b64482a18cb26d29b7e2b760f344d7af2ad9823a) Thanks [@Silthus](https://github.com/Silthus)! - Opt a recipient out of email topics, or back in, with `posthog.emails.setPreferences({ to, topics, allMarketing })`. One call sends the whole change in one request, using the client's `secretKey`.
  (2026-11-12)

## 5.69.0

### Minor Changes

- [#5634](https://github.com/PostHog/posthog-js/pull/5634) [`ccd042a`](https://github.com/PostHog/posthog-js/commit/ccd042afcaf85a2c3767a8fe794de2c4dfaa1126) Thanks [@Silthus](https://github.com/Silthus)! - `posthog.emails.send()` takes a React Email element as `react` and renders it with the optional peer `@react-email/render`.
  (2026-11-11)

## 5.68.2

### Patch Changes

- [#5637](https://github.com/PostHog/posthog-js/pull/5637) [`5fc2aab`](https://github.com/PostHog/posthog-js/commit/5fc2aabfda1ddd494f520f2f69e0ddf8bbedea4b) Thanks [@andehen](https://github.com/andehen)! - With `POSTHOG_CAPTURE_MODE=v1`, capture now retries `404` and `429` responses like `408` and `5xx` instead of failing the batch at once.
  (2026-11-10)

## 5.68.1

### Patch Changes

- [#5649](https://github.com/PostHog/posthog-js/pull/5649) [`69b3cb8`](https://github.com/PostHog/posthog-js/commit/69b3cb8a72ff1c56fd53f922961b8fe9607d99b4) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix empty OR and legacy cohort group matching, and fall back to the server for unsupported group types.
  (2026-11-10)

## 5.68.0

### Minor Changes

- [#5642](https://github.com/PostHog/posthog-js/pull/5642) [`21eb6bb`](https://github.com/PostHog/posthog-js/commit/21eb6bb4e1ff56f539c3f2e7db728a20d9393809) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - feat(node): let the NestJS interceptor take the request's distinct ID from a `getDistinctId` option or from identity already set in the PostHog context
  (2026-11-10)

## 5.67.2

### Patch Changes

- [#5648](https://github.com/PostHog/posthog-js/pull/5648) [`f413efc`](https://github.com/PostHog/posthog-js/commit/f413efc47a7810af81de0c8f0c032bd0f6932834) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix nested cohort `not_in` conditions in local feature flag evaluation.
  (2026-11-10)

## 5.67.1

### Patch Changes

- [#5626](https://github.com/PostHog/posthog-js/pull/5626) [`44e6251`](https://github.com/PostHog/posthog-js/commit/44e62517c5ff4089a6c316ca4796677a4072ba30) Thanks [@luantaraschi](https://github.com/luantaraschi)! - Relative date filters in local flag evaluation no longer roll past the end of a shorter month. `1m` on March 31 now resolves to February 28, matching the flags service.
  (2026-11-10)
- Updated dependencies [[`44e6251`](https://github.com/PostHog/posthog-js/commit/44e62517c5ff4089a6c316ca4796677a4072ba30)]:
  - @posthog/core@1.67.1

## 5.67.0

### Minor Changes

- [#5596](https://github.com/PostHog/posthog-js/pull/5596) [`9ffdaf6`](https://github.com/PostHog/posthog-js/commit/9ffdaf6075bfaa18de4b6a2cacc9c8fea1aac04c) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): add `instrumentRequest` and `posthogHonoMiddleware` for fetch-API servers (Hono, Bun, Deno, Next route handlers). They read `x-posthog-session-id`, wrap the request in `withContext`, open a server span that continues `traceparent` and is named by route, mark 5xx as errors, and record `http.server.request.duration` and `http.server.request.count`.

  feat(core): add `PostHogMetrics.flushCoalesced()`, a flush that callers can request once per unit of work: concurrent calls share one queued send, and it waits out a metrics backoff. (2026-11-10)

### Patch Changes

- Updated dependencies [[`9ffdaf6`](https://github.com/PostHog/posthog-js/commit/9ffdaf6075bfaa18de4b6a2cacc9c8fea1aac04c)]:
  - @posthog/core@1.67.0

## 5.66.0

### Minor Changes

- [#5633](https://github.com/PostHog/posthog-js/pull/5633) [`12d1f15`](https://github.com/PostHog/posthog-js/commit/12d1f15a96b5b2180d674967b5bb5de240698013) Thanks [@Silthus](https://github.com/Silthus)! - Convex functions in the default runtime can now import `posthog-node` without `"use node"`.
  (2026-11-10)

## 5.65.0

### Minor Changes

- [#5598](https://github.com/PostHog/posthog-js/pull/5598) [`fb313fe`](https://github.com/PostHog/posthog-js/commit/fb313fe7f5259fc104cff213aa07c24d03fbfd23) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): stamp the configured `serviceName` (from `traces` or `metrics`) on events as `service_name`
  (2026-11-10)

- [#5599](https://github.com/PostHog/posthog-js/pull/5599) [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): add a logs API, `posthog.logger.info(...)` and `posthog.captureLog(...)`, configured with the `logs` option. Records attach the active span's trace and span ids and the `withContext` distinctId and sessionId, and `serviceName` defaults to the traces or metrics one.
  (2026-11-10)

- [#5599](https://github.com/PostHog/posthog-js/pull/5599) [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): expose `traceId` and `spanId` getters on the `Span` handle, for correlating logs from other loggers with a trace without parsing `traceparent()`
  (2026-11-10)

### Patch Changes

- Updated dependencies [[`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082)]:
  - @posthog/core@1.66.0

## 5.64.0

### Minor Changes

- [#5594](https://github.com/PostHog/posthog-js/pull/5594) [`bfbaff7`](https://github.com/PostHog/posthog-js/commit/bfbaff7e597428cdd6f683c78e60e651f6d2c590) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): expose `traceId` and `spanId` getters on the `Span` handle, for correlating logs from other loggers with a trace without parsing `traceparent()`
  (2026-11-09)

### Patch Changes

- Updated dependencies [[`fac34e4`](https://github.com/PostHog/posthog-js/commit/fac34e4b57b8fd0bdc5acb11451891adbe53f36f), [`bfbaff7`](https://github.com/PostHog/posthog-js/commit/bfbaff7e597428cdd6f683c78e60e651f6d2c590)]:
  - @posthog/core@1.65.0

## 5.63.2

### Patch Changes

- [#5540](https://github.com/PostHog/posthog-js/pull/5540) [`f8e4866`](https://github.com/PostHog/posthog-js/commit/f8e48661baa72fd3586c6e00cde5bcf30fe486ea) Thanks [@andehen](https://github.com/andehen)! - Treat a `/flags` response whose `flags` field is not an object as a failed request instead of throwing a `TypeError`, and report it to `error` event listeners.
  (2026-11-09)

## 5.63.1

### Patch Changes

- [#5545](https://github.com/PostHog/posthog-js/pull/5545) [`28fe8c0`](https://github.com/PostHog/posthog-js/commit/28fe8c0aa0577db27affcc7445ab72d2a1f6ebb2) Thanks [@onmax](https://github.com/onmax)! - Parse Node stack frames for functions named `async` without a leading parenthesis in the filename.
  (2026-11-06)
- Updated dependencies [[`28fe8c0`](https://github.com/PostHog/posthog-js/commit/28fe8c0aa0577db27affcc7445ab72d2a1f6ebb2)]:
  - @posthog/core@1.64.1

## 5.63.0

### Minor Changes

- [#5580](https://github.com/PostHog/posthog-js/pull/5580) [`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f) Thanks [@haacked](https://github.com/haacked)! - `metrics.histogram()` accepts a `bounds` option that sets the histogram's bucket boundaries, and `beforeSend` sees and can change them. The first sample of a histogram (name and unit) fixes its bounds until the client resets. A later sample with different bounds is recorded in the fixed buckets and logs a warning, and a sample with invalid bounds is dropped. The experimental `posthog.flags.request.duration` histogram now uses the bounds `[50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]` ms, so its p50 and p95 resolve between 50ms and 5s. This changes the metric's buckets, which its experimental status allows.
  (2026-11-05)

### Patch Changes

- Updated dependencies [[`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f)]:
  - @posthog/core@1.64.0

## 5.62.0

### Minor Changes

- [#5509](https://github.com/PostHog/posthog-js/pull/5509) [`71c2464`](https://github.com/PostHog/posthog-js/commit/71c24646209d686c39b516c000d3e3412447774b) Thanks [@Silthus](https://github.com/Silthus)! - `posthog.emails.send()` can now send email content your code rendered, such as HTML from React Email. Give the email a `templateKey` and a `subject`, and pass `html`, `text` or both.

  ```ts
  const posthog = new PostHog("phc_...", { secretKey: "phs_..." });

  const { data, error } = await posthog.emails.send({
    to: "user@example.com",
    distinctId: "user_123",
    templateKey: "password-reset",
    subject: "Reset your password",
    html: renderedHtml,
  });
  if (error) throw error;

  // 'delivered', 'bounced', ...
  const { data: status } = await posthog.emails.get(data.id);
  ```

  You need a project secret API key, the kind that starts with `phs_`. Create one under **Project secret API keys** in your project settings. Set its **Transactional email** scope to Write to send emails, or to Read for a key that only reads statuses. Pass it to the client as `secretKey`. Set `appHost` to your PostHog app URL when you self-host PostHog or send through a reverse proxy.

  PostHog records each email's delivery, opens and clicks on the person with that `distinctId`. It groups every email with the same `templateKey`, so you see their metrics and logs in one place. The SDK retries a request that hits a network error, a rate limit or an outage twice by default. Every send carries an idempotency key, so a retry never sends the email twice. Pass your own `idempotencyKey`, such as `welcome:user_123`, and your job runner's retries are safe too.

  A send with your own content also takes `from`, `replyTo` and `captureEngagement: false`. Set `migratedFrom` on the client to tell PostHog which email provider you moved from. A failed call returns an `EmailError` with PostHog's `code` and the HTTP `statusCode`.

  Docs: [Send transactional emails with Node.js](https://posthog.com/docs/workflows/transactional-emails/node) and the [transactional email overview](https://posthog.com/docs/workflows/transactional-emails). (2026-11-05)

## 5.61.3

### Patch Changes

- [#5532](https://github.com/PostHog/posthog-js/pull/5532) [`88744a9`](https://github.com/PostHog/posthog-js/commit/88744a9945691e8b88c0c9ee7f716ec6b93192af) Thanks [@marandaneto](https://github.com/marandaneto)! - Skip client-only flag warnings and unnecessary server fallback during bulk evaluation.
  (2026-11-05)

## 5.61.2

### Patch Changes

- [#5487](https://github.com/PostHog/posthog-js/pull/5487) [`c019e96`](https://github.com/PostHog/posthog-js/commit/c019e969bc3ef182d04eaa1d612225866855baa4) Thanks [@mayteio](https://github.com/mayteio)! - `posthog.emails.send()` now sends a flat request body with `template_id` and `distinct_id` at the top level.
  (2026-11-02)

## 5.61.1

### Patch Changes

- [#5472](https://github.com/PostHog/posthog-js/pull/5472) [`de8435f`](https://github.com/PostHog/posthog-js/commit/de8435f08d73955d19d893f4a446f291c3abf9bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - fix: exception autocapture now captures unhandled promise rejections when the app or framework (for example Next.js, Nitro or PM2) has its own `unhandledRejection` listener, without changing what Node does with the rejection. Each occurrence is captured once per project, however many clients the app creates, and an error reported more than once in the same turn of the event loop (rethrown by a host listener, or one Error object rejected by two promises) is captured once. When the process survives the error, autocapture captures it at the end of the current turn of the event loop, so that a `captureException` call for the same error in that turn, from the app's own listener or a framework's error hook such as Nitro's, is the one sent, with its `distinctId` and properties. A `captureException` call for an error that autocapture already captured in the same turn is skipped. When the app flushes or shuts down a client, that client captures at once what is still waiting for the end of the turn, so a crash handler that flushes or shuts down and then exits still sends the error. A crash is captured whatever the error, an `AbortError` or a framework's control flow included. A rejection that the app handles only later is still captured, as Node reports it as unhandled. Next.js and React control-flow errors and `AbortError` rejections are skipped when the process survives them.
  (2026-10-30)

## 5.61.0

### Minor Changes

- [#5418](https://github.com/PostHog/posthog-js/pull/5418) [`c705824`](https://github.com/PostHog/posthog-js/commit/c705824357b00a1187302224a58f478d1f652a54) Thanks [@mayteio](https://github.com/mayteio)! - Send transactional email from a PostHog email template with `posthog.emails.send()`, using the new `appHost`, `emailRequestTimeoutMs` and `emailRequestMaxRetries` client options. Read what happened to a sent email with `posthog.emails.get(id)`, using the message ID that `send()` returned.
  (2026-10-30)

### Patch Changes

- Updated dependencies [[`c705824`](https://github.com/PostHog/posthog-js/commit/c705824357b00a1187302224a58f478d1f652a54)]:
  - @posthog/core@1.62.0

## 5.60.1

### Patch Changes

- [#5471](https://github.com/PostHog/posthog-js/pull/5471) [`0058ef9`](https://github.com/PostHog/posthog-js/commit/0058ef9664f27224de6377ec18d786bdc0e67e4d) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - fix: let later conditions resolve a flag locally when an unexpected error follows a filter that local evaluation cannot check, instead of failing the whole flag
  (2026-10-29)

- [#5471](https://github.com/PostHog/posthog-js/pull/5471) [`0058ef9`](https://github.com/PostHog/posthog-js/commit/0058ef9664f27224de6377ec18d786bdc0e67e4d) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - fix: fall back to the server when a flag depends on a flag that only the server can evaluate (for example, one with a static cohort), instead of letting a later condition choose a different value locally. `unresolvedFlags` reports such a flag as `unresolved_dependency`
  (2026-10-29)

## 5.60.0

### Minor Changes

- [#5270](https://github.com/PostHog/posthog-js/pull/5270) [`4b25f7f`](https://github.com/PostHog/posthog-js/commit/4b25f7f1d8fff0e442f6cf9403beec2b4a96b743) Thanks [@DanielVisca](https://github.com/DanielVisca)! - The Express and NestJS integrations can read the session ID, and the distinct ID of an identified user, from the posthog-js cookie when a request has no tracing headers, so backend events link to browser sessions on same-site requests without frontend configuration. Turn it on with the `readPostHogCookie` option.
  (2026-10-29)

## 5.59.0

### Minor Changes

- [#5252](https://github.com/PostHog/posthog-js/pull/5252) [`503c3ea`](https://github.com/PostHog/posthog-js/commit/503c3ea1ee79d3ff8c6cce90c9e455a0455af50a) Thanks [@andehen](https://github.com/andehen)! - Reads from an `evaluateFlags()` snapshot now honor `sendFeatureFlagEvent: false`, and `isEnabled()` / `getFlag()` accept a `sendFeatureFlagEvents` option that overrides it for one read. If you set `sendFeatureFlagEvent: false` and rely on snapshot reads for experiment exposures, pass `sendFeatureFlagEvents: true` on those reads.
  (2026-10-28)

### Patch Changes

- Updated dependencies [[`503c3ea`](https://github.com/PostHog/posthog-js/commit/503c3ea1ee79d3ff8c6cce90c9e455a0455af50a)]:
  - @posthog/core@1.61.2

## 5.58.0

### Minor Changes

- [#5314](https://github.com/PostHog/posthog-js/pull/5314) [`096131d`](https://github.com/PostHog/posthog-js/commit/096131dc7cf6115217996ff8fccace5598ed1e31) Thanks [@pauldambra](https://github.com/pauldambra)! - Add an optional OpenTelemetry context processor, and an optional `signal` that ends a context's lifetime.
  (2026-10-28)

## 5.57.2

### Patch Changes

- [#5422](https://github.com/PostHog/posthog-js/pull/5422) [`b5036c4`](https://github.com/PostHog/posthog-js/commit/b5036c46ccef4f653a9cb13b32543e3fa2a45c6d) Thanks [@posthog](https://github.com/apps/posthog)! - fix: esbuild no longer fails to bundle posthog-node when the optional `@opentelemetry/api` peer is not installed
  (2026-10-25)

## 5.57.1

### Patch Changes

- [#5385](https://github.com/PostHog/posthog-js/pull/5385) [`faacff0`](https://github.com/PostHog/posthog-js/commit/faacff022eb958e3c2180c6d9867f5568fdf4237) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Apply the client `privacyMode` option to AI integrations, keep prompts out of errors, provider metadata and OTel spans in privacy mode, and redact MCP tool credentials
  (2026-10-23)

- [#5354](https://github.com/PostHog/posthog-js/pull/5354) [`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back instead of returning inconsistent local regex flag results for Unicode and advanced patterns.
  (2026-10-23)
- Updated dependencies [[`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d)]:
  - @posthog/core@1.60.1

## 5.57.0

### Minor Changes

- [#5234](https://github.com/PostHog/posthog-js/pull/5234) [`1991b99`](https://github.com/PostHog/posthog-js/commit/1991b9962749653599d03b54d160368dbfc8009b) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - feat: report flags local evaluation could not resolve on `evaluateFlags()` snapshots via `unresolvedFlags`, tag reads of them with `local_evaluation_inconclusive`, and warn once about flags whose definition local evaluation does not support

  Behavior changes:
  - A condition with a filter local evaluation cannot check and a filter that does not match now resolves locally as no match, instead of falling back to a server request or staying unresolved.
  - `$feature_flag_called` events from snapshot reads report `local_evaluation_inconclusive` instead of `flag_missing` for these flags.
  - The load-time warning now also logs with `strictLocalEvaluation: true`. (2026-10-22)

### Patch Changes

- Updated dependencies [[`1991b99`](https://github.com/PostHog/posthog-js/commit/1991b9962749653599d03b54d160368dbfc8009b)]:
  - @posthog/core@1.60.0

## 5.56.4

### Patch Changes

- [#5350](https://github.com/PostHog/posthog-js/pull/5350) [`17260e5`](https://github.com/PostHog/posthog-js/commit/17260e501d6ae4b2fae17a2822c6a2f6d4addfe4) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back from local flag evaluation when a required property value is undefined.
  (2026-10-21)
- Updated dependencies [[`17260e5`](https://github.com/PostHog/posthog-js/commit/17260e501d6ae4b2fae17a2822c6a2f6d4addfe4)]:
  - @posthog/core@1.59.3

## 5.56.3

### Patch Changes

- [#5307](https://github.com/PostHog/posthog-js/pull/5307) [`189da75`](https://github.com/PostHog/posthog-js/commit/189da75c7a52b319843a13405c1343565f0d4e25) Thanks [@quotentiroler](https://github.com/quotentiroler)! - Local flag evaluation now matches a null property with string operators like the flags service, so negated operators such as `not_icontains` match instead of failing.
  (2026-10-21)
- Updated dependencies [[`189da75`](https://github.com/PostHog/posthog-js/commit/189da75c7a52b319843a13405c1343565f0d4e25)]:
  - @posthog/core@1.59.2

## 5.56.2

### Patch Changes

- [#5263](https://github.com/PostHog/posthog-js/pull/5263) [`cd31356`](https://github.com/PostHog/posthog-js/commit/cd3135648ae506f5e00d044d6f7443ec1ff3f311) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow local feature flag evaluation from a shared definition cache without a secret or personal API key.
  (2026-10-16)

## 5.56.1

### Patch Changes

- [#5289](https://github.com/PostHog/posthog-js/pull/5289) [`e6598be`](https://github.com/PostHog/posthog-js/commit/e6598be4d3f4c09c47d4c052987fafd33fc3f59e) Thanks [@pauldambra](https://github.com/pauldambra)! - Link captured exceptions to active OpenTelemetry traces when the API is available.
  (2026-10-14)

## 5.56.0

### Minor Changes

- [#5291](https://github.com/PostHog/posthog-js/pull/5291) [`7c10169`](https://github.com/PostHog/posthog-js/commit/7c10169546b1fcfcfff74d05d8d80ba1913b3543) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Attach trace exemplars to metrics recorded inside sampled spans.
  (2026-10-13)

### Patch Changes

- Updated dependencies [[`7c10169`](https://github.com/PostHog/posthog-js/commit/7c10169546b1fcfcfff74d05d8d80ba1913b3543)]:
  - @posthog/core@1.59.0

## 5.55.3

### Patch Changes

- [#5281](https://github.com/PostHog/posthog-js/pull/5281) [`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `before_send` callback types to accept non-null events while still allowing `null` returns to drop events.
  (2026-10-12)
- Updated dependencies [[`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5)]:
  - @posthog/core@1.58.1

## 5.55.2

### Patch Changes

- [#5268](https://github.com/PostHog/posthog-js/pull/5268) [`74d7eb2`](https://github.com/PostHog/posthog-js/commit/74d7eb268172b016142dd66495a7e68fc9c9bf47) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify which server-only credentials to use for local evaluation when a project API key is supplied instead.
  (2026-10-11)

## 5.55.1

### Patch Changes

- [#5134](https://github.com/PostHog/posthog-js/pull/5134) [`175413f`](https://github.com/PostHog/posthog-js/commit/175413fcf632ae7242354ee9cc4f463b3e0b2833) Thanks [@posthog](https://github.com/apps/posthog)! - Evict only the least recently used distinct ids from the `$feature_flag_called` dedupe cache instead of clearing it entirely. `distinctIdHasSentFlagCalls` now returns a snapshot, so writing or deleting individual keys on it no longer changes deduplication.
  (2026-10-08)

## 5.55.0

### Minor Changes

- [#5140](https://github.com/PostHog/posthog-js/pull/5140) [`2d2560a`](https://github.com/PostHog/posthog-js/commit/2d2560abd173fda85888ddcdd5889a612f2cef8c) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow `featureFlagsPollingInterval: null` to disable automatic local flag polling while retaining initialization and manual refresh.
  (2026-09-30)

## 5.54.1

### Patch Changes

- [#4832](https://github.com/PostHog/posthog-js/pull/4832) [`ac479db`](https://github.com/PostHog/posthog-js/commit/ac479db0b3542ec9ec4ef991470be3450e2bad2e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Support snake_case feature flag cache payloads while preserving compatibility with camelCase providers and cached data.
  (2026-09-25)

## 5.54.0

### Minor Changes

- [#5099](https://github.com/PostHog/posthog-js/pull/5099) [`e3955f8`](https://github.com/PostHog/posthog-js/commit/e3955f894d583dcda1da41b7580b002db924e552) Thanks [@marandaneto](https://github.com/marandaneto)! - Expose feature flag evaluation reasons and preserve them in OpenFeature resolution metadata.
  (2026-09-25)

## 5.53.0

### Minor Changes

- [#5050](https://github.com/PostHog/posthog-js/pull/5050) [`31dd1ad`](https://github.com/PostHog/posthog-js/commit/31dd1adbe2fbf938902ec284e81b87622bf218cc) Thanks [@posthog](https://github.com/apps/posthog)! - Read a feature flag's evaluation runtime with `getFeatureFlagEvaluationRuntime(key)` and `getFeatureFlagKeysByEvaluationRuntime(runtime)`
  (2026-09-23)

## 5.52.6

### Patch Changes

- [#5078](https://github.com/PostHog/posthog-js/pull/5078) [`f4704ac`](https://github.com/PostHog/posthog-js/commit/f4704ac317abd11ff6a98d3ea375335e329676f1) Thanks [@rubychilds](https://github.com/rubychilds)! - Honor `filters.holdout` during local feature flag evaluation. A user in an experiment holdout now receives the `holdout-<id>` variant instead of being bucketed into a regular variant, matching how the server evaluates the same flag. The holdout is resolved before the release conditions, so a held-out user never reaches the flag's targeting — including when those conditions would have excluded them, so `isFeatureEnabled` can return true where it previously returned false. Experiments with an active holdout will see variant assignment change for the held-out share of traffic on upgrade, bringing locally evaluated assignments in line with server-evaluated ones.
  (2026-09-23)
- Updated dependencies [[`f4704ac`](https://github.com/PostHog/posthog-js/commit/f4704ac317abd11ff6a98d3ea375335e329676f1)]:
  - @posthog/core@1.55.2

## 5.52.5

### Patch Changes

- [#5018](https://github.com/PostHog/posthog-js/pull/5018) [`9cd8ebd`](https://github.com/PostHog/posthog-js/commit/9cd8ebd0ce025a36af999a5f3e8f7fe647f85431) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop dropping long spans that end: `maxSpanAgeMs` now evicts spans only once `maxLiveSpans` is reached, so a span that runs past the age limit and then ends is exported, and its children are no longer orphaned.
  (2026-09-21)

- [#4800](https://github.com/PostHog/posthog-js/pull/4800) [`aad7464`](https://github.com/PostHog/posthog-js/commit/aad7464894ef8ebd57e293929af9917caf9f4df7) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect the definitions response's `property_matching_version` during local feature flag evaluation. Version 2 uses explicit boolean/string equality and per-member array matching, while missing or other versions retain service legacy matching (including empty-array truthiness). Preserve the version in Node definition caches and Convex persisted definitions, and propagate it through person, group, cohort and dependency evaluation without mixing snapshots during reloads. Existing numeric ambiguity fallback and SemVer parsing policies are unchanged.
  (2026-09-21)
- Updated dependencies [[`9cd8ebd`](https://github.com/PostHog/posthog-js/commit/9cd8ebd0ce025a36af999a5f3e8f7fe647f85431), [`aad7464`](https://github.com/PostHog/posthog-js/commit/aad7464894ef8ebd57e293929af9917caf9f4df7)]:
  - @posthog/core@1.55.1

## 5.52.4

### Patch Changes

- [#4885](https://github.com/PostHog/posthog-js/pull/4885) [`39a8980`](https://github.com/PostHog/posthog-js/commit/39a89801877f684b599550ae2fc944fec347e042) Thanks [@decknamec](https://github.com/decknamec)! - Server-side feature flags now resolve in posthog-node and posthog-edge even when a proxy rewrites the request's `User-Agent`. Flags restricted to the `client` runtime now resolve to `undefined` in these SDKs, where a rewritten `User-Agent` previously let them through.
  (2026-09-15)
- Updated dependencies [[`39a8980`](https://github.com/PostHog/posthog-js/commit/39a89801877f684b599550ae2fc944fec347e042)]:
  - @posthog/core@1.54.2

## 5.52.3

### Patch Changes

- [#4941](https://github.com/PostHog/posthog-js/pull/4941) [`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f) Thanks [@marandaneto](https://github.com/marandaneto)! - Capture causes and AggregateError members with relationship metadata and individual stacks, limiting output to 50 entries and 1,000 member inspections.
  (2026-09-15)
- Updated dependencies [[`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f)]:
  - @posthog/core@1.54.1

## 5.52.2

### Patch Changes

- [#4951](https://github.com/PostHog/posthog-js/pull/4951) [`55c5142`](https://github.com/PostHog/posthog-js/commit/55c51429d964bdb8b5814dc052bcaeacd1416d56) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix Express exception events reporting the initial response status instead of the final HTTP status.
  (2026-09-14)

## 5.52.1

### Patch Changes

- [#4908](https://github.com/PostHog/posthog-js/pull/4908) [`4a3c74b`](https://github.com/PostHog/posthog-js/commit/4a3c74bff482ad626e769ff8c8ad51353b0509cd) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Child spans now share their parent's clock, so a child no longer appears to start before or end after its parent by up to a millisecond, or by more when the system clock is adjusted mid-trace.
  (2026-09-11)
- Updated dependencies [[`4a3c74b`](https://github.com/PostHog/posthog-js/commit/4a3c74bff482ad626e769ff8c8ad51353b0509cd)]:
  - @posthog/core@1.53.1

## 5.52.0

### Minor Changes

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add experimental distributed tracing to `posthog-node`: `startSpan`, `withSpan` and `getActiveSpan` record spans against a new `traces` client option. A service with tracing off still forwards an inbound `traceparent`, including from spans nested inside the one that received it, so a distributed trace is not severed. A `traceparent` may be passed as the one-element array `req.headersDistinct` gives. A `beforeSpanSend` hook sees every span before it is exported and may edit or drop it, and `maxAttributesPerSpan`, `maxEventsPerSpan`, `maxAttributeValueLength`, `maxLiveSpans` and `maxSpanAgeMs` bound what a single span and a single process may hold.
  (2026-09-10)

### Patch Changes

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop a throwing getter in `metrics.resourceAttributes` from breaking every metrics export — the key is recorded as `[Unserializable]` instead.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Honor `Retry-After` when the ingestion endpoint refuses a logs or metrics batch, instead of retrying on the SDK's own schedule alone. A refusal naming a longer wait extends the one being served, up to five minutes from when it started. Retry delays now carry jitter so clients refused together do not return together, and metrics backs off exponentially across consecutive failures rather than retrying on a fixed interval.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Logs and metrics now always send `service.name` and `telemetry.sdk.*`, even when a `resourceAttributes` value is too large to encode in full. Previously that value could crowd them out, and the records reached PostHog with no service attribution.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop sending logs and metrics batches over 10 MiB, or too large to serialize at all, instead of spending a request to discover the endpoint refuses them.
  (2026-09-10)
- Updated dependencies [[`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c), [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c)]:
  - @posthog/core@1.53.0

## 5.51.8

### Patch Changes

- [#4798](https://github.com/PostHog/posthog-js/pull/4798) [`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd) Thanks [@posthog](https://github.com/apps/posthog)! - fix(error-tracking): collapse repeated frame cycles in parsed stack traces to reduce grouping differences caused by recursion depth, while preserving distinct throw locations
  (2026-09-09)
- Updated dependencies [[`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd)]:
  - @posthog/core@1.51.1

## 5.51.7

### Patch Changes

- [#4785](https://github.com/PostHog/posthog-js/pull/4785) [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify feature flag return-value terminology across SDK APIs. A `false` value is a conclusive off evaluation, while `undefined` means no evaluation is available. Remote evaluation omits globally inactive flags, whereas backend local evaluation can resolve cached inactive definitions to `false`.
  (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829)]:
  - @posthog/core@1.50.6

## 5.51.6

### Patch Changes

- [#4719](https://github.com/PostHog/posthog-js/pull/4719) [`56148bd`](https://github.com/PostHog/posthog-js/commit/56148bd4557e0d0b62a36c01069ef0dd07a9ec57) Thanks [@github-actions](https://github.com/apps/github-actions)! - Expose exception capture methods through the `IPostHog` interface.
  (2026-09-01)

## 5.51.5

### Patch Changes

- [#4661](https://github.com/PostHog/posthog-js/pull/4661) [`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b) Thanks [@marandaneto](https://github.com/marandaneto)! - Match local feature flag string operators, exact-value coercion, and JSON stringification with the flags service.
  (2026-09-01)

- [#4708](https://github.com/PostHog/posthog-js/pull/4708) [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Change `bigint` attributes on logs, metrics and spans to send as an int64 rather than as a string.
  (2026-09-01)
- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a)]:
  - @posthog/core@1.50.0

## 5.51.4

### Patch Changes

- [#4636](https://github.com/PostHog/posthog-js/pull/4636) [`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Narrow the `pinterest` entry in the bot-detection blocklist to `pinterestbot`, so real users on Pinterest's in-app browser (whose UA also contains the substring `pinterest`) are no longer misclassified as bots and silently excluded from analytics. The crawler's other UA variant remains covered by the existing generic `bot.htm` entry, so no bot-detection coverage is lost.
  (2026-08-27)

- [#4660](https://github.com/PostHog/posthog-js/pull/4660) [`dfc3b59`](https://github.com/PostHog/posthog-js/commit/dfc3b59af4edf2b661626041134c79700c514853) Thanks [@posthog](https://github.com/apps/posthog)! - Honor `evaluationContexts` during local evaluation — flags whose evaluation contexts don't overlap the configured list are no longer evaluated locally and resolve to `undefined`.
  (2026-08-27)
- Updated dependencies [[`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7)]:
  - @posthog/core@1.49.1

## 5.51.3

### Patch Changes

- [#4651](https://github.com/PostHog/posthog-js/pull/4651) [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat omitted local evaluation properties as inconclusive for `is_not_set`.
  (2026-08-27)
- Updated dependencies [[`7902e44`](https://github.com/PostHog/posthog-js/commit/7902e445d0a66b93bd4c7febce04cdf8836ea86b), [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524)]:
  - @posthog/core@1.48.12

## 5.51.2

### Patch Changes

- [#4639](https://github.com/PostHog/posthog-js/pull/4639) [`1faeb74`](https://github.com/PostHog/posthog-js/commit/1faeb749974a0c49ad86a6cb68ac4cd5f6414084) Thanks [@marandaneto](https://github.com/marandaneto)! - Handle empty feature flag evaluation key scopes without running local or remote evaluation.
  (2026-08-25)

- [#4610](https://github.com/PostHog/posthog-js/pull/4610) [`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74) Thanks [@marandaneto](https://github.com/marandaneto)! - Share feature flag matching, hashing, variant, and payload evaluation helpers across the Node.js and Convex SDKs without changing their runtime-specific SemVer behavior.
  (2026-08-25)
- Updated dependencies [[`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74), [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12)]:
  - @posthog/core@1.48.11

## 5.51.1

### Patch Changes

- [#4614](https://github.com/PostHog/posthog-js/pull/4614) [`3593c43`](https://github.com/PostHog/posthog-js/commit/3593c43e98269cbe0bc18e697d38b8c862419b09) Thanks [@iamomiid](https://github.com/iamomiid)! - The Node SDK now sends the raw gzip bytes as the request body instead of wrapping them in a `Blob`. On Node 24.16 and later, reading a `Blob` request body leaks a native `BlobReader` that is never released, so a service calling `capture()` and `flush()` once per request grew by roughly 2.3 KB of heap per event and never gave it back. This completes the work in #4423: switching to `node:zlib` removed the compression-time Blob reads, but the body itself was still a Blob and still got read once per request. Compression behaviour, headers and the wire format are unchanged, and the edge build keeps using `CompressionStream`.
  (2026-08-24)
- Updated dependencies [[`3593c43`](https://github.com/PostHog/posthog-js/commit/3593c43e98269cbe0bc18e697d38b8c862419b09)]:
  - @posthog/core@1.48.9

## 5.51.0

### Minor Changes

- [#4564](https://github.com/PostHog/posthog-js/pull/4564) [`233ac88`](https://github.com/PostHog/posthog-js/commit/233ac88afd0168476178bda66d9f823a95bac068) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back to remote evaluation when a requested flag is missing from loaded local definitions. This
  changes scoped calls that previously omitted the flag without making a request. (2026-08-24)

## 5.50.0

### Minor Changes

- [#4484](https://github.com/PostHog/posthog-js/pull/4484) [`557140e`](https://github.com/PostHog/posthog-js/commit/557140e4bb344eb22b5bbd1d324487b3fcef895e) Thanks [@posthog](https://github.com/apps/posthog)! - `FeatureFlagEvaluations.isEnabled()` now accepts an optional `defaultValue` option, returned whenever the flag has no value (missing key, not loaded, or a failed request). A flag with a present value — including `false` and variant strings — always wins over `defaultValue`. Purely additive; omitting the option preserves the existing `false`-on-miss behavior.
  (2026-08-21)

## 5.49.4

### Patch Changes

- [#4569](https://github.com/PostHog/posthog-js/pull/4569) [`00d22ea`](https://github.com/PostHog/posthog-js/commit/00d22ea71400190a0154d1a961b3f52652c50a1e) Thanks [@v11t](https://github.com/v11t)! - fix getFeatureFlagResult returning null variant instead of undefined when remotely evaluated
  (2026-08-21)

## 5.49.3

### Patch Changes

- [#4583](https://github.com/PostHog/posthog-js/pull/4583) [`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix logs and metrics being silently dropped when an attribute holds a very large integer, a function, a symbol, a sparse array, or a truncated emoji.
  Cap log and metric attributes at 20 levels of nesting, 1,000 entries per object and 10,000 values in total, marking anything beyond as `[Truncated]`.
  Type `OtlpAnyValue.intValue` as `string | number` — code reading that field must handle both. (2026-08-21)
- Updated dependencies [[`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395)]:
  - @posthog/core@1.48.7

## 5.49.2

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)
- Updated dependencies [[`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916), [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259)]:
  - @posthog/core@1.48.6

## 5.49.1

### Patch Changes

- [#4521](https://github.com/PostHog/posthog-js/pull/4521) [`0a0206f`](https://github.com/PostHog/posthog-js/commit/0a0206f907f4b58dc28f36aa1fc441b55c489faf) Thanks [@marandaneto](https://github.com/marandaneto)! - Normalize capture timestamp overrides to equivalent UTC ISO strings in the browser and Node.js SDKs and shared core.
  (2026-08-14)
- Updated dependencies [[`0a0206f`](https://github.com/PostHog/posthog-js/commit/0a0206f907f4b58dc28f36aa1fc441b55c489faf)]:
  - @posthog/core@1.48.1

## 5.49.0

### Minor Changes

- [#4289](https://github.com/PostHog/posthog-js/pull/4289) [`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Public beta `captureAi()` / `captureAiImmediate()`: AI events on a dedicated isolated endpoint with the event UUID returned. New `enableFullAiCapture` option replaces the internal `_useAiLane` / `_enableMultimodalCapture`; wrappers route through the AI endpoint and skip redaction/truncation when set (privacy mode still wins).
  (2026-08-13)

### Patch Changes

- Updated dependencies [[`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f)]:
  - @posthog/core@1.48.0

## 5.48.2

### Patch Changes

- [#4506](https://github.com/PostHog/posthog-js/pull/4506) [`a77115b`](https://github.com/PostHog/posthog-js/commit/a77115bbfdd9e89a8510ad2faf9e8327863c2a33) Thanks [@marandaneto](https://github.com/marandaneto)! - Log shutdown timeouts without rejecting, and correct the Node.js `shutdown()` return type to `Promise<void>`.
  (2026-08-12)
- Updated dependencies [[`a77115b`](https://github.com/PostHog/posthog-js/commit/a77115bbfdd9e89a8510ad2faf9e8327863c2a33)]:
  - @posthog/core@1.47.1

## 5.48.1

### Patch Changes

- [#4346](https://github.com/PostHog/posthog-js/pull/4346) [`4751b33`](https://github.com/PostHog/posthog-js/commit/4751b33a0498fa36a9d2e11a98d4ef94ca60c5dc) Thanks [@marandaneto](https://github.com/marandaneto)! - Enforce configured request timeouts while consuming Capture V1 response bodies.
  (2026-08-06)

- [#4423](https://github.com/PostHog/posthog-js/pull/4423) [`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Use Node's zlib gzip implementation for Node SDK payloads to avoid sustained memory growth from frequent Web Streams compression.
  (2026-08-06)
- Updated dependencies [[`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1)]:
  - @posthog/core@1.46.9

## 5.48.0

### Minor Changes

- [#4342](https://github.com/PostHog/posthog-js/pull/4342) [`fa3457f`](https://github.com/PostHog/posthog-js/commit/fa3457fcb21acf7bb1c9f217bd4b6445d763bb88) Thanks [@haacked](https://github.com/haacked)! - Support the `starts_with`, `not_starts_with`, `ends_with`, and `not_ends_with` property filter operators in feature flag local evaluation. Matching is case-insensitive and mirrors `icontains`, so flags using these operators no longer fall back to remote evaluation.
  (2026-08-05)

## 5.47.11

### Patch Changes

- [#4380](https://github.com/PostHog/posthog-js/pull/4380) [`3c40b6c`](https://github.com/PostHog/posthog-js/commit/3c40b6cecd66633d16f3f94ec6614af656445f2e) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep request timeouts active through response body consumption and clarify eventual event UUID deduplication semantics.
  (2026-08-05)
- Updated dependencies [[`3c40b6c`](https://github.com/PostHog/posthog-js/commit/3c40b6cecd66633d16f3f94ec6614af656445f2e)]:
  - @posthog/core@1.46.8

## 5.47.10

### Patch Changes

- [#4287](https://github.com/PostHog/posthog-js/pull/4287) [`d3c4538`](https://github.com/PostHog/posthog-js/commit/d3c4538b7c22aa468aa0ab9e0edb63d2966618e7) Thanks [@posthog](https://github.com/apps/posthog)! - Keep `$referring_domain` and canonical `utm_*`/campaign parameters on minimal `$feature_flag_called` events. Previously the minimal allowlist stripped every campaign parameter, so a flag-called event landing first in a session could set the session's UTM attribution and channel type to NULL in web analytics.
  (2026-08-04)
- Updated dependencies [[`d3c4538`](https://github.com/PostHog/posthog-js/commit/d3c4538b7c22aa468aa0ab9e0edb63d2966618e7)]:
  - @posthog/core@1.46.7

## 5.47.9

### Patch Changes

- [#4350](https://github.com/PostHog/posthog-js/pull/4350) [`facb4c1`](https://github.com/PostHog/posthog-js/commit/facb4c1e173c0afc6b4c14154a0e65ed239d43f4) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `enableExceptionAutocapture` suppressing Node's default crash on unhandled promise rejections; fatal rejections in `strict` or `warn-with-error-code` mode and rejections handled by another `unhandledRejection` listener are no longer captured.
  (2026-08-04)

## 5.47.8

### Patch Changes

- [#4348](https://github.com/PostHog/posthog-js/pull/4348) [`d4ffb83`](https://github.com/PostHog/posthog-js/commit/d4ffb83a1bebeb99edc8e9452a674c146c22f033) Thanks [@marandaneto](https://github.com/marandaneto)! - Schedule local feature flag polls after each request settles.
  (2026-08-04)
- Updated dependencies [[`821a2c6`](https://github.com/PostHog/posthog-js/commit/821a2c6bc46c61b988f92557f52a0b84afb342a8)]:
  - @posthog/core@1.46.6

## 5.47.7

### Patch Changes

- [#4352](https://github.com/PostHog/posthog-js/pull/4352) [`1cf9c6d`](https://github.com/PostHog/posthog-js/commit/1cf9c6d555b3a774bfa0bd109de290656e64d662) Thanks [@marandaneto](https://github.com/marandaneto)! - Bound stack source context reads and skip non-regular or oversized files.
  (2026-08-03)

## 5.47.6

### Patch Changes

- [#4381](https://github.com/PostHog/posthog-js/pull/4381) [`f3a71a1`](https://github.com/PostHog/posthog-js/commit/f3a71a1f462384543de5f39762c3c1ed7b532be8) Thanks [@marandaneto](https://github.com/marandaneto)! - Clear completed lifecycle timeout handles so successful shutdowns do not leave timers running.
  (2026-08-03)
- Updated dependencies [[`f3a71a1`](https://github.com/PostHog/posthog-js/commit/f3a71a1f462384543de5f39762c3c1ed7b532be8)]:
  - @posthog/core@1.46.4

## 5.47.5

### Patch Changes

- [#4155](https://github.com/PostHog/posthog-js/pull/4155) [`eb0a793`](https://github.com/PostHog/posthog-js/commit/eb0a7930eebf2474dc03846b36891dc33df112f7) Thanks [@ATKasem](https://github.com/ATKasem)! - fix: `personProperties` and `groupProperties` on the feature flag methods are no longer typed as `Record<string, string>`, so numeric and boolean values type-check without a cast. Local evaluation already handled them — `matchProperty` takes `Record<string, any>` and compares numerically for `gt`/`gte`/`lt`/`lte` — only the public types disagreed. These now use the shared `Properties` type (`personProperties?: Properties`, `groupProperties?: Record<string, Properties>`), matching `setPersonPropertiesForFlags`/`setGroupPropertiesForFlags` so the `any` can be narrowed later. Types only, no runtime change.
  (2026-08-03)
- Updated dependencies [[`eb0a793`](https://github.com/PostHog/posthog-js/commit/eb0a7930eebf2474dc03846b36891dc33df112f7)]:
  - @posthog/core@1.46.3

## 5.47.4

### Patch Changes

- [#4347](https://github.com/PostHog/posthog-js/pull/4347) [`7c3a9af`](https://github.com/PostHog/posthog-js/commit/7c3a9af42be80051705f7fe820623dd7e1b879d5) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve events added to a full queue while an earlier batch is being flushed.
  (2026-08-03)
- Updated dependencies [[`7c3a9af`](https://github.com/PostHog/posthog-js/commit/7c3a9af42be80051705f7fe820623dd7e1b879d5)]:
  - @posthog/core@1.46.2

## 5.47.3

### Patch Changes

- [#4349](https://github.com/PostHog/posthog-js/pull/4349) [`0e2b371`](https://github.com/PostHog/posthog-js/commit/0e2b371f7bf3a32fbb5b7079c9adf4b106a35b29) Thanks [@marandaneto](https://github.com/marandaneto)! - Apply the feature flag definition request timeout while consuming the response body.
  (2026-07-31)

- [#4349](https://github.com/PostHog/posthog-js/pull/4349) [`0e2b371`](https://github.com/PostHog/posthog-js/commit/0e2b371f7bf3a32fbb5b7079c9adf4b106a35b29) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep the feature flag definition request timeout active until the request settles.
  (2026-07-31)

## 5.47.2

### Patch Changes

- [#4332](https://github.com/PostHog/posthog-js/pull/4332) [`b9a241e`](https://github.com/PostHog/posthog-js/commit/b9a241ec862ba5b753ef34d94c856257bdff2a2f) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix `identify()` leaving a user anonymous when the supplied ID already matches the persisted distinct ID (for example after a non-identified bootstrap seeded the same ID). The user is now marked identified and a person-processed `$set` event is captured. Ports the same fix from posthog-js (browser) to the shared core used by React Native, Node, and posthog-js-lite.
  (2026-07-31)
- Updated dependencies [[`b9a241e`](https://github.com/PostHog/posthog-js/commit/b9a241ec862ba5b753ef34d94c856257bdff2a2f)]:
  - @posthog/core@1.46.1

## 5.47.1

### Patch Changes

- [#4351](https://github.com/PostHog/posthog-js/pull/4351) [`15aad20`](https://github.com/PostHog/posthog-js/commit/15aad20f31cfd04318a88a808d2befd6a9f0f7a8) Thanks [@marandaneto](https://github.com/marandaneto)! - Isolate NestJS request context per Observable subscription.
  (2026-07-31)

## 5.47.0

### Minor Changes

- [#4308](https://github.com/PostHog/posthog-js/pull/4308) [`6e7f3ae`](https://github.com/PostHog/posthog-js/commit/6e7f3aeaf65d66d015508aec0618c0d7fe505db5) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Emit the release id that posthog-cli injects into your bundle as `$release_id` on `$exception` events, so PostHog can attach exceptions to a release without joining through symbol sets. Adds `getInjectedReleaseId()` to `@posthog/core`. The property is only attached when an injected release id can be read.
  (2026-07-30)

### Patch Changes

- Updated dependencies [[`6e7f3ae`](https://github.com/PostHog/posthog-js/commit/6e7f3aeaf65d66d015508aec0618c0d7fe505db5)]:
  - @posthog/core@1.46.0

## 5.46.1

### Patch Changes

- [#4234](https://github.com/PostHog/posthog-js/pull/4234) [`6c8fde0`](https://github.com/PostHog/posthog-js/commit/6c8fde02691d7f4aae257b6d7b0753e72d946ccb) Thanks [@hpouillot](https://github.com/hpouillot)! - Normalize V8 Promise combinator stack frames so input indexes are not treated as source filenames.
  (2026-07-23)
- Updated dependencies [[`6c8fde0`](https://github.com/PostHog/posthog-js/commit/6c8fde02691d7f4aae257b6d7b0753e72d946ccb)]:
  - @posthog/core@1.45.1

## 5.46.0

### Minor Changes

- [#4172](https://github.com/PostHog/posthog-js/pull/4172) [`9621830`](https://github.com/PostHog/posthog-js/commit/9621830c359a9955ffec0db61164e5fc450e5443) Thanks [@haacked](https://github.com/haacked)! - send minimal `$feature_flag_called` events when the server enables it

  When the v2 `/flags` response carries `minimalFlagCalledEvents: true` (or, for posthog-node local evaluation, the flag-definitions payload carries `minimal_flag_called_events: true`) and the evaluated flag is not linked to an experiment (`$feature_flag_has_experiment === false`), `$feature_flag_called` events are rebuilt from a strict allowlist of flag-evaluation, processing-control, and SDK-identity properties. Super properties, `$set`/`$set_once`, the `$feature/<key>` enumeration, `$active_feature_flags`, and the context envelope are stripped. Any missing signal (no gate on the response, bootstrapped or locally injected flags, `has_experiment` unknown) falls back to the full event, and experiment-linked flags always send the full envelope. The gate is stored alongside the cached flags (posthog-js persistence, posthog-node poller state) and is server-controlled, with no SDK-side configuration. `before_send` runs after the filter and may re-add stripped properties. (2026-07-20)

### Patch Changes

- Updated dependencies [[`9621830`](https://github.com/PostHog/posthog-js/commit/9621830c359a9955ffec0db61164e5fc450e5443)]:
  - @posthog/core@1.44.0

## 5.45.2

### Patch Changes

- [#4168](https://github.com/PostHog/posthog-js/pull/4168) [`06d19a2`](https://github.com/PostHog/posthog-js/commit/06d19a2c5ab7801971219f8b50131f19e5f0ed17) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Avoid Next.js Edge runtime warnings for native compression and fatal error handling.
  (2026-07-16)
- Updated dependencies [[`06d19a2`](https://github.com/PostHog/posthog-js/commit/06d19a2c5ab7801971219f8b50131f19e5f0ed17)]:
  - @posthog/core@1.43.1

## 5.45.1

### Patch Changes

- [#4164](https://github.com/PostHog/posthog-js/pull/4164) [`9eb2b28`](https://github.com/PostHog/posthog-js/commit/9eb2b28c55b47379005b273d8a0baba6f87c7730) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Fix the default Node.js event flush interval at 5 seconds.
  (2026-07-16)

## 5.45.0

### Minor Changes

- [#4159](https://github.com/PostHog/posthog-js/pull/4159) [`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110) Thanks [@haacked](https://github.com/haacked)! - add `$feature_flag_has_experiment` to `$feature_flag_called` events

  `$feature_flag_called` events now carry a `$feature_flag_has_experiment` boolean sourced from the server's `has_experiment` flag metadata (the `/flags?v=2` response for remote evaluation, the `/api/feature_flag/local_evaluation` definitions for posthog-node local evaluation). The property is only sent when the server explicitly reports `has_experiment`; it is omitted entirely when the value is unknown (older servers, missing metadata, bootstrapped or locally injected flags). (2026-07-16)

### Patch Changes

- Updated dependencies [[`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110)]:
  - @posthog/core@1.43.0

## 5.44.0

### Minor Changes

- [#4153](https://github.com/PostHog/posthog-js/pull/4153) [`fc2cb2e`](https://github.com/PostHog/posthog-js/commit/fc2cb2e6e7accf23ed1f075f6da996f6ba575276) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Raise the default `maxQueueSize` from 1000 to 10000. Backend workloads are more likely to burst-enqueue events synchronously ahead of a flush than browser/mobile clients, so the previous default risked silently dropping events under bursty load. An explicit `maxQueueSize` option still overrides this default.
  (2026-07-15)

### Patch Changes

- Updated dependencies [[`fc2cb2e`](https://github.com/PostHog/posthog-js/commit/fc2cb2e6e7accf23ed1f075f6da996f6ba575276)]:
  - @posthog/core@1.42.1

## 5.43.0

### Minor Changes

- [#4117](https://github.com/PostHog/posthog-js/pull/4117) [`1eddff7`](https://github.com/PostHog/posthog-js/commit/1eddff74e63ff539eb3144f075b14ab5ffec84cc) Thanks [@DanielVisca](https://github.com/DanielVisca)! - add the posthog.metrics API (count, gauge, histogram) to posthog-node — alpha

  Backend services can now record metrics through the same statsd-style pre-aggregating client the browser SDK ships, with no OpenTelemetry setup:

  ```ts
  const client = new PostHog("phc_...", {
    metrics: { serviceName: "billing-worker" },
  });
  client.metrics.count("invoices.processed", 1, {
    attributes: { plan: "pro" },
  });
  client.metrics.gauge("queue.depth", 42);
  client.metrics.histogram("job.duration", 187, { unit: "ms" });
  ```

  Samples aggregate in memory and flush as OTLP/JSON to `/i/v1/metrics` (one data point per series per window). Pending metrics are flushed on `shutdown()`. Core gains `_sendMetricsBatch` on `PostHogCoreStateless` (same outcome contract as `_sendLogsBatch`) and a shared `resolveMetricsConfig`, so any core-based SDK can host `PostHogMetrics`. (2026-07-15)

### Patch Changes

- Updated dependencies [[`1eddff7`](https://github.com/PostHog/posthog-js/commit/1eddff74e63ff539eb3144f075b14ab5ffec84cc)]:
  - @posthog/core@1.42.0

## 5.42.0

### Minor Changes

- [#4101](https://github.com/PostHog/posthog-js/pull/4101) [`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9) Thanks [@posthog](https://github.com/apps/posthog)! - Expose the error tracking rate-limiter config via the new `exceptionRateLimiterRefillRate` and `exceptionRateLimiterBucketSize` options. Burst protection is scoped per exception type (each distinct `$exception` type gets its own token bucket, with no aggregate cap across types), so these let customers with high-cardinality exception types tune the per-type allowance.
  (2026-07-14)

### Patch Changes

- Updated dependencies [[`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9)]:
  - @posthog/core@1.41.0

## 5.41.0

### Minor Changes

- [#4105](https://github.com/PostHog/posthog-js/pull/4105) [`203284a`](https://github.com/PostHog/posthog-js/commit/203284ad0234a667153ec96c34d0e61c4847f4b2) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Add opt-in Capture V1 support. Set the `POSTHOG_CAPTURE_MODE=v1` environment variable to submit analytics events to the Capture V1 endpoint (`/i/v1/analytics/events`) instead of the legacy `/batch/` endpoint, on both the batched and immediate send paths. The default remains `v0`, so existing behavior is unchanged unless you opt in. Opt-in is env-var-only during the transition (no public option), so nothing on the API surface has to be removed when v1 later becomes the default.

  Capture V1 uses Bearer auth, lifts legacy `$`-sentinel properties into a typed `options` object, and does per-event partial retry with exponential backoff clamped against `Retry-After`. Dropped and undelivered events are surfaced on the client `error` channel as a `CaptureV1Error`. `$ai_*` events continue to use the legacy submitter for now, regardless of the capture mode.

  In `v1` mode, `$ai_*` events are routed to an isolated in-memory queue and flushed independently of the Capture V1 queue, so the two transports never share a batch and a failure on one cannot re-send events already accepted on the other. Each queue keeps its own retry/durability semantics: the legacy queue re-queues on network failure (retrying on later flushes), while the V1 queue exhausts the sender's own attempt budget per cycle and then surfaces the failure rather than re-queuing. (2026-07-11)

### Patch Changes

- Updated dependencies [[`203284a`](https://github.com/PostHog/posthog-js/commit/203284ad0234a667153ec96c34d0e61c4847f4b2)]:
  - @posthog/core@1.40.2

## 5.40.0

### Minor Changes

- [#4060](https://github.com/PostHog/posthog-js/pull/4060) [`0b49a4c`](https://github.com/PostHog/posthog-js/commit/0b49a4cc6e76285b6164a4a3e596049bb5b5d4ae) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `secretKey` config as the canonical alias for the deprecated `personalApiKey` (accepts a Personal API Key or Project Secret API Key).
  (2026-07-07)

## 5.39.4

### Patch Changes

- [#4047](https://github.com/PostHog/posthog-js/pull/4047) [`0c11747`](https://github.com/PostHog/posthog-js/commit/0c11747de9ca10a48f840fff1814c33c71742736) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop duplicating `distinct_id` inside `/flags` person properties.
  (2026-07-02)
- Updated dependencies [[`5e7e132`](https://github.com/PostHog/posthog-js/commit/5e7e132757682e4f91d40601506b635f346c7b67)]:
  - @posthog/core@1.39.5

## 5.39.3

### Patch Changes

- [#4055](https://github.com/PostHog/posthog-js/pull/4055) [`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry `/flags` requests that receive HTTP 502 or 504 responses across SDKs that use the shared core flags client.
  (2026-07-02)
- Updated dependencies [[`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0)]:
  - @posthog/core@1.39.4

## 5.39.2

### Patch Changes

- [#4028](https://github.com/PostHog/posthog-js/pull/4028) [`a664b81`](https://github.com/PostHog/posthog-js/commit/a664b815dd074c8eed87830904fa182306d07e6b) Thanks [@marandaneto](https://github.com/marandaneto)! - Make Node `flush()` wait for pending asynchronous SDK work before draining the event queue, so events produced by helpers like `captureException()` are not missed. Pending work rejections no longer prevent queued events from flushing.
  (2026-07-01)
- Updated dependencies [[`a664b81`](https://github.com/PostHog/posthog-js/commit/a664b815dd074c8eed87830904fa182306d07e6b)]:
  - @posthog/core@1.39.3

## 5.39.1

### Patch Changes

- [#4029](https://github.com/PostHog/posthog-js/pull/4029) [`b36b1cc`](https://github.com/PostHog/posthog-js/commit/b36b1cc2bf771bc944a304c9523d0991a31a5fbd) Thanks [@marandaneto](https://github.com/marandaneto)! - Call `before_send` for identify, group identify, and alias events.
  (2026-06-30)

- [#4027](https://github.com/PostHog/posthog-js/pull/4027) [`ab118d2`](https://github.com/PostHog/posthog-js/commit/ab118d278856e5f995229ab476987fcac936a25a) Thanks [@marandaneto](https://github.com/marandaneto)! - Safely serialize event batches with circular property references instead of crashing during flush.
  (2026-06-30)
- Updated dependencies [[`ab118d2`](https://github.com/PostHog/posthog-js/commit/ab118d278856e5f995229ab476987fcac936a25a)]:
  - @posthog/core@1.39.2

## 5.39.0

### Minor Changes

- [#4006](https://github.com/PostHog/posthog-js/pull/4006) [`0063128`](https://github.com/PostHog/posthog-js/commit/0063128fc443158e44c9b6bab623420fc04d8c4c) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add `groupIdentifyImmediate()` to await the network request when identifying a group, mirroring `captureImmediate`/`identifyImmediate`/`aliasImmediate`. Useful in edge/serverless environments where the background queue may not flush. The Convex integration now uses it directly instead of routing `$groupidentify` through `captureImmediate`.
  (2026-06-30)

### Patch Changes

- Updated dependencies [[`0063128`](https://github.com/PostHog/posthog-js/commit/0063128fc443158e44c9b6bab623420fc04d8c4c)]:
  - @posthog/core@1.39.0

## 5.38.8

### Patch Changes

- [#3974](https://github.com/PostHog/posthog-js/pull/3974) [`08b404b`](https://github.com/PostHog/posthog-js/commit/08b404b5cd5506041df0ecc512ea9d950a3387e7) Thanks [@mjfaga](https://github.com/mjfaga)! - Fix local evaluation ignoring the `in`/`not_in` operator on cohort-based flag conditions. "Not in
  cohort" was evaluated as "in cohort", inverting cohort-exclusion flags. Now applies the operator to
  the cohort membership result. (2026-06-29)

## 5.38.7

### Patch Changes

- [#3961](https://github.com/PostHog/posthog-js/pull/3961) [`619a25c`](https://github.com/PostHog/posthog-js/commit/619a25ce5d4aa5a5f82724863facff4e0029e44b) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry feature flag requests after transient network errors only. The feature flag request retry count defaults to 1 and can be set to 0 to disable retries.
  (2026-06-29)
- Updated dependencies [[`619a25c`](https://github.com/PostHog/posthog-js/commit/619a25ce5d4aa5a5f82724863facff4e0029e44b)]:
  - @posthog/core@1.38.1

## 5.38.6

### Patch Changes

- [#3896](https://github.com/PostHog/posthog-js/pull/3896) [`606ef43`](https://github.com/PostHog/posthog-js/commit/606ef43d69fd09a00a67df2a404d8739cc50c654) Thanks [@GauthierPLM](https://github.com/GauthierPLM)! - Only stamp $groups from the top-level `groups` when present
  (2026-06-26)

## 5.38.5

### Patch Changes

- [#3955](https://github.com/PostHog/posthog-js/pull/3955) [`8e9689a`](https://github.com/PostHog/posthog-js/commit/8e9689a9018d184b80f32fc4874686d7243970e2) Thanks [@marandaneto](https://github.com/marandaneto)! - Dedupe feature flag called events per returned flag value.
  (2026-06-24)
- Updated dependencies [[`8e9689a`](https://github.com/PostHog/posthog-js/commit/8e9689a9018d184b80f32fc4874686d7243970e2)]:
  - @posthog/core@1.37.3

## 5.38.4

### Patch Changes

- [#3938](https://github.com/PostHog/posthog-js/pull/3938) [`6391106`](https://github.com/PostHog/posthog-js/commit/6391106fd4bcbddb9a63a13338929a4c1918a70a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Respect `disable_capture_url_hashes` when capturing Express and NestJS request URLs.
  (2026-06-23)

## 5.38.3

### Patch Changes

- [#3937](https://github.com/PostHog/posthog-js/pull/3937) [`4d59d0e`](https://github.com/PostHog/posthog-js/commit/4d59d0e10f92ad3444e14dc171997c21aba57929) Thanks [@marandaneto](https://github.com/marandaneto)! - Deprecate the Node SDK Sentry integration and point users to PostHog Error Tracking for Node.
  (2026-06-23)
- Updated dependencies [[`440e370`](https://github.com/PostHog/posthog-js/commit/440e370fda48d629352f3280471a228ee973dcb0)]:
  - @posthog/core@1.37.0

## 5.38.2

### Patch Changes

- [#3903](https://github.com/PostHog/posthog-js/pull/3903) [`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate custom event UUID overrides and generate new UUIDs when invalid.
  (2026-06-19)
- Updated dependencies [[`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce)]:
  - @posthog/core@1.35.3

## 5.38.1

### Patch Changes

- [#3886](https://github.com/PostHog/posthog-js/pull/3886) [`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending deprecated no-op top-level `type`, `library`, and `library_version` fields in event batch payloads. Use `properties.$lib` and `properties.$lib_version` for SDK metadata; legacy queued `library` and `library_version` values are used as fallbacks when the official `$` properties are missing.
  (2026-06-18)
- Updated dependencies [[`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561)]:
  - @posthog/core@1.35.2

## 5.38.0

### Minor Changes

- [#3845](https://github.com/PostHog/posthog-js/pull/3845) [`a0553b3`](https://github.com/PostHog/posthog-js/commit/a0553b305679f995e244cad7498c7521cb4c849d) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `setPersonProperties()` and `unsetPersonProperties()` helpers to manage person properties from the Node.js SDK.
  (2026-06-16)

### Patch Changes

- Updated dependencies [[`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9), [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e)]:
  - @posthog/core@1.33.0

## 5.37.1

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad)]:
  - @posthog/core@1.32.4

## 5.37.0

### Minor Changes

- [#3705](https://github.com/PostHog/posthog-js/pull/3705) [`d6fc0a5`](https://github.com/PostHog/posthog-js/commit/d6fc0a50fa2c2650869e3444a030533753ff0b4f) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - feat(feature-flags): support the `early_exit` condition option in local evaluation. When a flag enables early exit, evaluation now stops and returns `false` as soon as a condition group's property filters match but the rollout percentage excludes the user, instead of falling through to later groups — matching the server-side evaluation behavior.
  (2026-06-12)

## 5.36.17

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.3

## 5.36.16

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2

## 5.36.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.1

## 5.36.14

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - @posthog/core@1.32.0

## 5.36.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.4

## 5.36.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.3

## 5.36.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.2

## 5.36.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.1

## 5.36.9

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/core@1.31.0

## 5.36.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.14

## 5.36.7

### Patch Changes

- [#3748](https://github.com/PostHog/posthog-js/pull/3748) [`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce duplicate internal code found by dry4ts.
  (2026-06-09)
- Updated dependencies []:
  - @posthog/core@1.30.13

## 5.36.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.12

## 5.36.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.11

## 5.36.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.10

## 5.36.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.9

## 5.36.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.8

## 5.36.1

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.7

## 5.36.0

### Minor Changes

- [#3728](https://github.com/PostHog/posthog-js/pull/3728) [`9287c87`](https://github.com/PostHog/posthog-js/commit/9287c87b7d4cf00160269d0cc648074f27c0847a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add a configurable `$is_server` event property (default `true`) so PostHog can identify server-side events. Set `isServer: false` when using the SDK as a client/CLI so the device OS is attributed normally.
  (2026-06-04)

## 5.35.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.6

## 5.35.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.5

## 5.35.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.4

## 5.35.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.3

## 5.35.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.2

## 5.35.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.1

## 5.35.9

### Patch Changes

- [#3703](https://github.com/PostHog/posthog-js/pull/3703) [`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45) Thanks [@marandaneto](https://github.com/marandaneto)! - Disable/no-op initialization paths instead of throwing or sending requests when PostHog project tokens are missing or blank.
  (2026-06-01)
- Updated dependencies [[`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - @posthog/core@1.30.0

## 5.35.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.15

## 5.35.7

### Patch Changes

- Updated dependencies [[`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - @posthog/core@1.29.14

## 5.35.6

### Patch Changes

- [#3681](https://github.com/PostHog/posthog-js/pull/3681) [`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - unify captureException in posthog core
  (2026-05-28)
- Updated dependencies [[`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874)]:
  - @posthog/core@1.29.13

## 5.35.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.12

## 5.35.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.11

## 5.35.3

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10

## 5.35.2

### Patch Changes

- [#3658](https://github.com/PostHog/posthog-js/pull/3658) [`5d7a2d3`](https://github.com/PostHog/posthog-js/commit/5d7a2d336befb9c2b7be9ff1961d674623d33901) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Include group context in the $feature_flag_called deduplication key in \_captureFlagCalledEventIfNeeded, so events fire independently per group combination.
  (2026-05-25)

## 5.35.1

### Patch Changes

- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda)]:
  - @posthog/core@1.29.9

## 5.35.0

### Minor Changes

- [#3642](https://github.com/PostHog/posthog-js/pull/3642) [`18ea8b5`](https://github.com/PostHog/posthog-js/commit/18ea8b53f608607075c93bc18b29be8dfd41eb3f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Promote feature flag definition cache provider types to the main `posthog-node` export and deprecate `posthog-node/experimental` imports.
  (2026-05-21)

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.8

## 5.34.10

### Patch Changes

- [#3643](https://github.com/PostHog/posthog-js/pull/3643) [`f42f371`](https://github.com/PostHog/posthog-js/commit/f42f3710f8e8788ecffce742face8ad34db3ef1c) Thanks [@dmarticus](https://github.com/dmarticus)! - Reject semver values with leading zeros in local flag evaluation. Per semver 2.0.0 §2, numeric identifiers must not include leading zeros — values like `1.07.3` are not valid semver and should not match targeting conditions. Both override values and flag values are now validated; invalid inputs surface as `InconclusiveMatchError` so the condition does not match.
  (2026-05-21)

## 5.34.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.7

## 5.34.8

### Patch Changes

- [#3640](https://github.com/PostHog/posthog-js/pull/3640) [`12ef3f6`](https://github.com/PostHog/posthog-js/commit/12ef3f63d18831b8ceffe7e81cea07d0c8a392a7) Thanks [@hpouillot](https://github.com/hpouillot)! - Fix `identifyImmediate` to await the underlying network request. Previously the returned promise resolved before the `$identify` event was sent, causing events to be dropped when called from short-lived runtimes (Vercel/Cloudflare Workers, Convex actions) that exit immediately after `await`.
  (2026-05-21)

## 5.34.7

### Patch Changes

- Updated dependencies [[`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - @posthog/core@1.29.6

## 5.34.6

### Patch Changes

- [#3623](https://github.com/PostHog/posthog-js/pull/3623) [`e119eec`](https://github.com/PostHog/posthog-js/commit/e119eec0e4eaa3d6501d87cb745f25bbf247dcf7) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Fix six edge cases in local feature flag evaluation. `gt`/`gte`/`lt`/`lte` now compare numerically when both sides parse as finite numbers — previously a string override like `"10"` against numeric value `9` slipped into lexicographic comparison and returned false, and `parseFloat`'s NaN return value leaked through the old `!= null` guard. `is_not_set` now resolves locally — true when the property key is absent, false when present — instead of always throwing `InconclusiveMatchError` and forcing the flag to return undefined. Flag-level condition properties with `negation: true` are now correctly inverted, matching the existing cohort-path behavior in `matchPropertyGroup`. An inactive flag (`active: false`) now short-circuits to false even when `ensure_experience_continuity: true` — previously it threw `InconclusiveMatchError` and resolved to undefined. `is_set` now returns true for properties whose value is `null` or `undefined` as long as the key is present — `is_set` is about key presence, not value. Cohort property groups containing a flag-type property no longer silently skip the dependency; the cohort eval is now marked inconclusive so the flag returns undefined instead of a wrong definitive answer.
  (2026-05-19)

## 5.34.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.5

## 5.34.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.4

## 5.34.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.3

## 5.34.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.2

## 5.34.1

### Patch Changes

- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1

## 5.34.0

### Minor Changes

- [#3599](https://github.com/PostHog/posthog-js/pull/3599) [`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Expose UUID and cookie helpers from `@posthog/core` and `posthog-node` for users managing distinct_id outside the browser SDK (e.g. Lambda functions handing out cross-domain redirects). The helpers were already implemented in `@posthog/next` — this change lifts them to core so all SDKs can re-use them. `@posthog/next` now re-exports the same surface from `@posthog/core` to keep existing consumers working without churn. Closes #2143.
  (2026-05-12)

### Patch Changes

- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0

## 5.33.7

### Patch Changes

- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - @posthog/core@1.28.7

## 5.33.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.6

## 5.33.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.5

## 5.33.4

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.4

## 5.33.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.3

## 5.33.2

### Patch Changes

- [#3516](https://github.com/PostHog/posthog-js/pull/3516) [`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: consume fetch response body to prevent CF Workers runtime warnings
  (2026-05-04)
- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2

## 5.33.1

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1

## 5.33.0

### Minor Changes

- [#3476](https://github.com/PostHog/posthog-js/pull/3476) [`f8bc02f`](https://github.com/PostHog/posthog-js/commit/f8bc02f946b51f27f55f97351ca8d81a1fa54e9d) Thanks [@dmarticus](https://github.com/dmarticus)! - Add `evaluateFlags()` and a new `flags` option on `capture()` so a single `/flags` request powers both flag branching and event enrichment per incoming request:

  ```ts
  const flags = await posthog.evaluateFlags(distinctId, {
    personProperties: { plan: "enterprise" },
  });
  if (flags.isEnabled("new-dashboard")) {
    renderNewDashboard();
  }
  posthog.capture({ distinctId, event: "page_viewed", flags });
  ```

  The returned `FeatureFlagEvaluations` snapshot exposes `isEnabled()`, `getFlag()`, `getFlagPayload()` for branching, plus `onlyAccessed()` and `only([keys])` for filtering which flags get attached to a captured event. Pass `flagKeys: [...]` to `evaluateFlags()` to scope the underlying `/flags` request itself. `captureException()` / `captureExceptionImmediate()` accept a `flags` argument so `$exception` events carry the same flag context as the rest of your request's events.

  Deprecates `isFeatureEnabled()`, `getFeatureFlag()`, `getFeatureFlagPayload()`, and `capture({ sendFeatureFlags })`. They continue to work but now log a deduped `[PostHog] ... is deprecated` warning the first time they're used. Removal is planned for the next major version. (2026-05-02)

## 5.32.1

### Patch Changes

- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - @posthog/core@1.28.0

## 5.32.0

### Minor Changes

- [#3474](https://github.com/PostHog/posthog-js/pull/3474) [`70ba8f8`](https://github.com/PostHog/posthog-js/commit/70ba8f84649680a8c5e85b0deae00741075dc21b) Thanks [@patricio-posthog](https://github.com/patricio-posthog)! - feat(flags): support mixed targeting in local evaluation
  (2026-04-30)

## 5.31.0

### Minor Changes

- [#3491](https://github.com/PostHog/posthog-js/pull/3491) [`974e4b2`](https://github.com/PostHog/posthog-js/commit/974e4b273d36399e9491c88eb0a95aa23bca69b3) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add Express and NestJS request context support for PostHog tracing headers.
  (2026-04-29)

## 5.30.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.9

## 5.30.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.8

## 5.30.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.7

## 5.30.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.6

## 5.30.4

### Patch Changes

- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5

## 5.30.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.4

## 5.30.2

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.3

## 5.30.1

### Patch Changes

- Updated dependencies [[`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - @posthog/core@1.27.2

## 5.30.0

### Minor Changes

- [#3457](https://github.com/PostHog/posthog-js/pull/3457) [`eadbcd7`](https://github.com/PostHog/posthog-js/commit/eadbcd7b15e48e6d04f7cac487df25db2f73e9a7) Thanks [@hpouillot](https://github.com/hpouillot)! - send relative file paths in frames
  (2026-04-23)

## 5.29.7

### Patch Changes

- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - @posthog/core@1.27.1

## 5.29.6

### Patch Changes

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - @posthog/core@1.27.0

## 5.29.5

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - @posthog/core@1.26.0

## 5.29.4

### Patch Changes

- [#3407](https://github.com/PostHog/posthog-js/pull/3407) [`b26c57c`](https://github.com/PostHog/posthog-js/commit/b26c57c31574c6e2fddcf6a98551421fe90b559d) Thanks [@patricio-posthog](https://github.com/patricio-posthog)! - fix(flags): switch local evaluation polling from `/api/feature_flag/local_evaluation` to `/flags/definitions`
  (2026-04-21)

## 5.29.3

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)
- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3

## 5.29.2

### Patch Changes

- [#3351](https://github.com/PostHog/posthog-js/pull/3351) [`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56) Thanks [@dmarticus](https://github.com/dmarticus)! - Send $device_id as a top-level field in /flags requests so the feature flags service can use it for device-based bucketing during remote evaluation
  (2026-04-09)
- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2

## 5.29.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1

## 5.29.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - @posthog/core@1.25.0

## 5.28.11

### Patch Changes

- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5)]:
  - @posthog/core@1.24.6

## 5.28.10

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371)]:
  - @posthog/core@1.24.5

## 5.28.9

### Patch Changes

- Updated dependencies [[`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - @posthog/core@1.24.4

## 5.28.8

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3

## 5.28.7

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40)]:
  - @posthog/core@1.24.2

## 5.28.6

### Patch Changes

- [#3282](https://github.com/PostHog/posthog-js/pull/3282) [`5784dca`](https://github.com/PostHog/posthog-js/commit/5784dcaeb71f7e67d9c9df28f116886a573d19df) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: captureException now uses distinctId from request context
  (2026-03-26)

## 5.28.5

### Patch Changes

- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1

## 5.28.4

### Patch Changes

- Updated dependencies [[`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - @posthog/core@1.24.0

## 5.28.3

### Patch Changes

- [#3243](https://github.com/PostHog/posthog-js/pull/3243) [`697e423`](https://github.com/PostHog/posthog-js/commit/697e4237ca945caa33b26f35872951ad0e7530d4) Thanks [@hpouillot](https://github.com/hpouillot)! - fix captureExceptionImmediate return value
  (2026-03-18)

## 5.28.2

### Patch Changes

- [#3236](https://github.com/PostHog/posthog-js/pull/3236) [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Omit the config query parameter by default to request only the necessary data
  (2026-03-13)

- [#3236](https://github.com/PostHog/posthog-js/pull/3236) [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Client shutdown awaits the feature flags poller to stop
  (2026-03-13)
- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4

## 5.28.1

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3

## 5.28.0

### Minor Changes

- [#3197](https://github.com/PostHog/posthog-js/pull/3197) [`33e9fb4`](https://github.com/PostHog/posthog-js/commit/33e9fb4b3fae3676e10bdc2b0990e8ec229dd5be) Thanks [@hpouillot](https://github.com/hpouillot)! - Add nestjs integration with interceptor for context propagation
  (2026-03-05)

## 5.27.1

### Patch Changes

- [#3186](https://github.com/PostHog/posthog-js/pull/3186) [`4601bbc`](https://github.com/PostHog/posthog-js/commit/4601bbc3d8456ce36ea1065a44101415501d4729) Thanks [@dmarticus](https://github.com/dmarticus)! - Add semver comparison operators to local feature flag evaluation: semver_eq, semver_neq, semver_gt, semver_gte, semver_lt, semver_lte, semver_tilde, semver_caret, and semver_wildcard
  (2026-03-05)

## 5.27.0

### Minor Changes

- [#3187](https://github.com/PostHog/posthog-js/pull/3187) [`2eff595`](https://github.com/PostHog/posthog-js/commit/2eff595e137f2b430092ec4330a42261fb470764) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Accept a `waitUntil` method for serverless environments
  (2026-03-04)

## 5.26.2

### Patch Changes

- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347)]:
  - @posthog/core@1.23.2

## 5.26.1

### Patch Changes

- [#3163](https://github.com/PostHog/posthog-js/pull/3163) [`0dc03b0`](https://github.com/PostHog/posthog-js/commit/0dc03b02c6dc69dab3038efa2d2a56785e2fa276) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Improve local feature flag evaluation debugging by adding timestamp tracking. Locally evaluated flags now include timing information in `$feature_flag_called` events to help debug cache TTL and timing issues, matching what's available for remote evaluation.
  (2026-03-02)

## 5.26.0

### Minor Changes

- [#3144](https://github.com/PostHog/posthog-js/pull/3144) [`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: getFeatureFlagResult, getAllFlags, getAllFlagsAndPayloads now have context-sensitive overrides which do not require `distinctId` as a parameter, instead reading it from the current context.
  (2026-02-25)

- [#3144](https://github.com/PostHog/posthog-js/pull/3144) [`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add `enterContext()` to attach a context to the current async execution context
  (2026-02-25)

## 5.25.0

### Minor Changes

- [#3132](https://github.com/PostHog/posthog-js/pull/3132) [`301e75a`](https://github.com/PostHog/posthog-js/commit/301e75a8ecd7a983fc634d9ad9b521c8007a51d1) Thanks [@benjackwhite](https://github.com/benjackwhite)! - Officially adds support for super properties added with `.register` (it was available as a function but did not actually work previously)
  (2026-02-23)

## 5.24.17

### Patch Changes

- [#3107](https://github.com/PostHog/posthog-js/pull/3107) [`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - warning on manual capture('$exception')
  (2026-02-18)
- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971)]:
  - @posthog/core@1.23.1

## 5.24.16

### Patch Changes

- Updated dependencies [[`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - @posthog/core@1.23.0

## 5.24.15

### Patch Changes

- Updated dependencies [[`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e)]:
  - @posthog/core@1.22.0

## 5.24.14

### Patch Changes

- Updated dependencies [[`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d)]:
  - @posthog/core@1.21.0

## 5.24.13

### Patch Changes

- [#3056](https://github.com/PostHog/posthog-js/pull/3056) [`846a7f2`](https://github.com/PostHog/posthog-js/commit/846a7f23044cb65c458ee31cdbd6e8c93a73d3bf) Thanks [@richardsolomou](https://github.com/richardsolomou)! - feat: Add /edge subpath export for non-standard edge runtimes
  (2026-02-09)

## 5.24.12

### Patch Changes

- Updated dependencies [[`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51)]:
  - @posthog/core@1.20.2

## 5.24.11

### Patch Changes

- Updated dependencies [[`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556)]:
  - @posthog/core@1.20.1

## 5.24.10

### Patch Changes

- Updated dependencies [[`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e)]:
  - @posthog/core@1.20.0

## 5.24.9

### Patch Changes

- Updated dependencies [[`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b)]:
  - @posthog/core@1.19.0

## 5.24.8

### Patch Changes

- Updated dependencies [[`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a)]:
  - @posthog/core@1.18.0

## 5.24.7

### Patch Changes

- Updated dependencies [[`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca)]:
  - @posthog/core@1.17.0

## 5.24.6

### Patch Changes

- Updated dependencies [[`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64)]:
  - @posthog/core@1.16.0

## 5.24.5

### Patch Changes

- [#2987](https://github.com/PostHog/posthog-js/pull/2987) [`25f4173`](https://github.com/PostHog/posthog-js/commit/25f4173e01fd026cb71f036ce2bfb7caa6cb637d) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: before_send in node inferred the type as any instead of EventMessage or null
  (2026-01-29)

## 5.24.4

### Patch Changes

- Updated dependencies [[`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008)]:
  - @posthog/core@1.15.0

## 5.24.3

### Patch Changes

- Updated dependencies [[`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50)]:
  - @posthog/core@1.14.1

## 5.24.2

### Patch Changes

- Updated dependencies [[`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522)]:
  - @posthog/core@1.14.0

## 5.24.1

### Patch Changes

- Updated dependencies [[`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705)]:
  - @posthog/core@1.13.0

## 5.24.0

### Minor Changes

- [#2897](https://github.com/PostHog/posthog-js/pull/2897) [`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054) Thanks [@matheus-vb](https://github.com/matheus-vb)! - Add $feature_flag_error to $feature_flag_called events to track flag evaluation failures
  (2026-01-20)

### Patch Changes

- Updated dependencies [[`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054), [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4)]:
  - @posthog/core@1.12.0

## 5.23.0

### Minor Changes

- [#2900](https://github.com/PostHog/posthog-js/pull/2900) [`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11) Thanks [@dmarticus](https://github.com/dmarticus)! - Renamed `evaluationEnvironments` to `evaluationContexts` for clearer semantics. The term "contexts" better reflects that this feature is for specifying evaluation contexts (e.g., "web", "mobile", "checkout") rather than deployment environments (e.g., "staging", "production").

  ### Deprecated
  - `posthog.init` option `evaluationEnvironments` is now deprecated in favor of `evaluationContexts`. The old property will continue to work and will log a deprecation warning. It will be removed in a future major version.

  ### Migration Guide

  ````javascript
  // Before
  posthog.init('<ph_project_api_key>', {
      evaluationEnvironments: ['production', 'web', 'checkout'],
  })

  // After
  posthog.init('<ph_project_api_key>', {
      evaluationContexts: ['production', 'web', 'checkout'],
  })
  ``` (2026-01-19)
  ````

### Patch Changes

- Updated dependencies [[`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11)]:
  - @posthog/core@1.11.0

## 5.22.0

### Minor Changes

- [#2930](https://github.com/PostHog/posthog-js/pull/2930) [`c9b773a`](https://github.com/PostHog/posthog-js/commit/c9b773aefd25fcc81a60dff02348e8e724b87565) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: Bump node min. ^20.20.0 || >=22.22.0 due to https://nodejs.org/en/blog/vulnerability/january-2026-dos-mitigation-async-hooks
  (2026-01-19)

## 5.21.2

### Patch Changes

- [#2920](https://github.com/PostHog/posthog-js/pull/2920) [`099ee0c`](https://github.com/PostHog/posthog-js/commit/099ee0c3e4babc632abf52ecdc1df700c6087566) Thanks [@haacked](https://github.com/haacked)! - Add getFeatureFlagResult method to retrieve flag value and payload in a single API call.
  (2026-01-19)

## 5.21.1

### Patch Changes

- Updated dependencies [[`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2)]:
  - @posthog/core@1.10.0

## 5.21.0

### Minor Changes

- [#2883](https://github.com/PostHog/posthog-js/pull/2883) [`640fcdd`](https://github.com/PostHog/posthog-js/commit/640fcdd2dd7f412630190aa6fdecc4418246a87e) Thanks [@ordehi](https://github.com/ordehi)! - Add warning when experience continuity flags are detected during local evaluation, and new `strictLocalEvaluation` option.

  **Warning:** When using local evaluation with flags that have experience continuity enabled, a warning is now emitted explaining that these flags will cause server requests on every evaluation, negating local evaluation cost savings.

  **New option:** `strictLocalEvaluation: true` can be set at client init to prevent all server fallback for flag evaluations. Flags that cannot be evaluated locally will return `undefined` instead of making a server request. This is useful in high-volume environments where you want to guarantee no unexpected server costs. (2026-01-14)

## 5.20.0

### Minor Changes

- [#2593](https://github.com/PostHog/posthog-js/pull/2593) [`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026) Thanks [@daibhin](https://github.com/daibhin)! - track LLMA trace_id on exceptions and exception_id on traces
  (2026-01-08)

### Patch Changes

- Updated dependencies [[`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026), [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514)]:
  - @posthog/core@1.9.1

## 5.19.0

### Minor Changes

- [#2840](https://github.com/PostHog/posthog-js/pull/2840) [`84e4140`](https://github.com/PostHog/posthog-js/commit/84e4140a1cdb10a10eb4fc13ded9392d7fd8836b) Thanks [@ordehi](https://github.com/ordehi)! - Add overrideFeatureFlags() method for local testing and development
  (2026-01-06)

## 5.18.1

### Patch Changes

- [#2825](https://github.com/PostHog/posthog-js/pull/2825) [`5a4a8e2`](https://github.com/PostHog/posthog-js/commit/5a4a8e23eddb034f6a77e3cdccdd84db2c5d3a4a) Thanks [@haacked](https://github.com/haacked)! - getFeatureFlag() respects exponential backoff for HTTP 401, 403, and 429 responses.
  (2025-12-30)

## 5.18.0

### Minor Changes

- [#2782](https://github.com/PostHog/posthog-js/pull/2782) [`04065b9`](https://github.com/PostHog/posthog-js/commit/04065b9942da4545553859af5195587e5348bceb) Thanks [@haacked](https://github.com/haacked)! - Add $feature_flag_error to $feature_flag_called events when an error occurred while trying evaluate a flag
  (2025-12-22)

### Patch Changes

- Updated dependencies [[`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e)]:
  - @posthog/core@1.9.0

## 5.17.4

### Patch Changes

- Updated dependencies [[`6b0aabf`](https://github.com/PostHog/posthog-js/commit/6b0aabff893e44d1710b7d122a68bf023f4e0bd5)]:
  - @posthog/core@1.8.1

## 5.17.3

### Patch Changes

- Updated dependencies [[`2603a8d`](https://github.com/PostHog/posthog-js/commit/2603a8d6e1021cd8f84e8b61be77ce268435ebde)]:
  - @posthog/core@1.8.0

## 5.17.2

### Patch Changes

- [#2678](https://github.com/PostHog/posthog-js/pull/2678) [`ca4436e`](https://github.com/PostHog/posthog-js/commit/ca4436ecdca2412b1d068bcd3d5fcaf60bd2b114) Thanks [@haacked](https://github.com/haacked)! - Local evaluation polling sends If-None-Match header with latest etag to reduce bandwidth when no flags have changed.
  (2025-12-04)

## 5.17.1

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

- Updated dependencies [[`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4)]:
  - @posthog/core@1.7.1

## 5.17.0

### Minor Changes

- [#2671](https://github.com/PostHog/posthog-js/pull/2671) [`a1dde5c`](https://github.com/PostHog/posthog-js/commit/a1dde5c443292f0c290ecad9042912e56101f82d) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - make contexts inherit by default
  (2025-12-03)

## 5.16.0

### Minor Changes

- [#2603](https://github.com/PostHog/posthog-js/pull/2603) [`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0) Thanks [@dmarticus](https://github.com/dmarticus)! - add $feature_flag_evaluated_at properties to $feature_flag_called events
  (2025-12-03)

### Patch Changes

- Updated dependencies [[`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0)]:
  - @posthog/core@1.7.0

## 5.15.0

### Minor Changes

- [#2614](https://github.com/PostHog/posthog-js/pull/2614) [`2be0eb3`](https://github.com/PostHog/posthog-js/commit/2be0eb34da5c910230c08e2d88c1219ecb0d2556) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Improve cache initialization performance
  (2025-12-01)

- [#2588](https://github.com/PostHog/posthog-js/pull/2588) [`ef589b6`](https://github.com/PostHog/posthog-js/commit/ef589b660d596a4a254b0f7f51e5125b50a7ac78) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - add context support
  (2025-12-01)

## 5.14.1

### Patch Changes

- [#2636](https://github.com/PostHog/posthog-js/pull/2636) [`922afaf`](https://github.com/PostHog/posthog-js/commit/922afaf977fccabc20fac873e16046ce4fdefda5) Thanks [@hpouillot](https://github.com/hpouillot)! - forward session and distinct id in express error handler
  (2025-11-28)

## 5.14.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

### Patch Changes

- Updated dependencies [[`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86)]:
  - @posthog/core@1.6.0

## 5.13.3

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)
- Updated dependencies [[`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe)]:
  - @posthog/core@1.5.6

## 5.13.2

### Patch Changes

- Updated dependencies [[`83f5d07`](https://github.com/PostHog/posthog-js/commit/83f5d07e4ae8c2ae5c6926858b6095ebbfaf319f)]:
  - @posthog/core@1.5.5

## 5.13.1

### Patch Changes

- Updated dependencies [[`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288)]:
  - @posthog/core@1.5.4

## 5.13.0

### Minor Changes

- [#2600](https://github.com/PostHog/posthog-js/pull/2600) [`8972000`](https://github.com/PostHog/posthog-js/commit/89720003c495d7813c3117da42a3e2f73cc92d96) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: `fetch` is called without a bound context

  This prevents issues in edge runtimes such as Cloudflare (2025-11-19)

### Patch Changes

- [#2575](https://github.com/PostHog/posthog-js/pull/2575) [`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab) Thanks [@hpouillot](https://github.com/hpouillot)! - fix frame platform property for $exception events
  (2025-11-19)
- Updated dependencies [[`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab)]:
  - @posthog/core@1.5.3

## 5.12.0

### Minor Changes

- [#2594](https://github.com/PostHog/posthog-js/pull/2594) [`4ad3678`](https://github.com/PostHog/posthog-js/commit/4ad3678b8ab575923fe703bd4066f2ca8be4de98) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add `FlagDefinitionCacheProvider` interface and client configuration option

## 5.11.2

### Patch Changes

- Updated dependencies [[`87f9604`](https://github.com/PostHog/posthog-js/commit/87f96047739e67b847fe22137b97fc57f405b8d9)]:
  - @posthog/core@1.5.2

## 5.11.1

### Patch Changes

- Updated dependencies [[`d8d98c9`](https://github.com/PostHog/posthog-js/commit/d8d98c95f24b612110dbf52d228c0c3bd248cd58)]:
  - @posthog/core@1.5.1

## 5.11.0

### Minor Changes

- [#2520](https://github.com/PostHog/posthog-js/pull/2520) [`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606) Thanks [@lricoy](https://github.com/lricoy)! - Add bot pageview collection behind preview flag. Enables tracking bot traffic as `$bot_pageview` events when the `__preview_capture_bot_pageviews` flag is enabled.

### Patch Changes

- Updated dependencies [[`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606)]:
  - @posthog/core@1.5.0

## 5.10.4

### Patch Changes

- Updated dependencies [[`751b440`](https://github.com/PostHog/posthog-js/commit/751b44040c4c0c55a19df2ad0e5f215943620e51)]:
  - @posthog/core@1.4.0

## 5.10.3

### Patch Changes

- Updated dependencies [[`e0a6fe0`](https://github.com/PostHog/posthog-js/commit/e0a6fe013b5a1e92a6e7685f35f715199b716b34)]:
  - @posthog/core@1.3.1

## 5.10.2

### Patch Changes

- [#2470](https://github.com/PostHog/posthog-js/pull/2470) [`a581328`](https://github.com/PostHog/posthog-js/commit/a581328156d6ee50804cd740aa84c05d4e9c1f22) Thanks [@luke-belton](https://github.com/luke-belton)! - Fix crash caused by calling `getFeatureFlagPayloads` for a flag that depends on a static cohort

## 5.10.1

### Patch Changes

- [#2465](https://github.com/PostHog/posthog-js/pull/2465) [`1721aba`](https://github.com/PostHog/posthog-js/commit/1721aba7e30d1f4a3f5a3f9c1ce35af5af0a4583) Thanks [@haacked](https://github.com/haacked)! - Fix bug where flag doesn't fallback to the server correctly when one condition is a static cohort condition but a later condition matches.

## 5.10.0

### Minor Changes

- [#2417](https://github.com/PostHog/posthog-js/pull/2417) [`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa) Thanks [@dmarticus](https://github.com/dmarticus)! - feat: Add evaluation environments support for feature flags

  This PR implements support for evaluation environments in the posthog-node SDK, allowing users to specify which environment tags their SDK instance should use when evaluating feature flags.

  Users can now configure the SDK with an `evaluationEnvironments` option:

  ```typescript
  const client = new PostHog("api-key", {
    host: "https://app.posthog.com",
    evaluationEnvironments: ["production", "backend", "api"],
  });
  ```

  When set, only feature flags that have at least one matching evaluation tag will be evaluated for this SDK instance. Feature flags with no evaluation tags will always be evaluated.

### Patch Changes

- [#2431](https://github.com/PostHog/posthog-js/pull/2431) [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: remove deprecated attribute $exception_personURL from exception events

- Updated dependencies [[`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa), [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682)]:
  - @posthog/core@1.3.0

## 5.9.5

### Patch Changes

- Updated dependencies [[`10da2ee`](https://github.com/PostHog/posthog-js/commit/10da2ee0b8862ad0e32b68e452fae1bc77620bbf)]:
  - @posthog/core@1.2.4

## 5.9.4

### Patch Changes

- [#2414](https://github.com/PostHog/posthog-js/pull/2414) [`e19a384`](https://github.com/PostHog/posthog-js/commit/e19a384468d722c12f4ef21feb684da31f9dcd3b) Thanks [@hpouillot](https://github.com/hpouillot)! - create a common logger for node and react-native

- Updated dependencies [[`e19a384`](https://github.com/PostHog/posthog-js/commit/e19a384468d722c12f4ef21feb684da31f9dcd3b)]:
  - @posthog/core@1.2.3

## 5.9.3

### Patch Changes

- [#2406](https://github.com/PostHog/posthog-js/pull/2406) [`ea58d34`](https://github.com/PostHog/posthog-js/commit/ea58d34c62e139f11d5b41bf67b52624308deffa) Thanks [@dmarticus](https://github.com/dmarticus)! - Use `SubtleCrypto` directly to compute SHA-1 hashes, fix "module not found" warning in edge runtimes.

## 5.9.2

### Patch Changes

- [#2370](https://github.com/PostHog/posthog-js/pull/2370) [`5820942`](https://github.com/PostHog/posthog-js/commit/582094255fa87009b02a4e193c3e63ef4621d9d0) Thanks [@hpouillot](https://github.com/hpouillot)! - remove testing from posthog-core

- Updated dependencies [[`5820942`](https://github.com/PostHog/posthog-js/commit/582094255fa87009b02a4e193c3e63ef4621d9d0)]:
  - @posthog/core@1.2.2

## 5.9.1

### Patch Changes

- [#2356](https://github.com/PostHog/posthog-js/pull/2356) [`caecb94`](https://github.com/PostHog/posthog-js/commit/caecb94493f6b85003ecbd6750a81e27139b1fa5) Thanks [@hpouillot](https://github.com/hpouillot)! - use core error tracking processing

- Updated dependencies [[`caecb94`](https://github.com/PostHog/posthog-js/commit/caecb94493f6b85003ecbd6750a81e27139b1fa5)]:
  - @posthog/core@1.2.1

## 5.9.0

### Minor Changes

- [#2348](https://github.com/PostHog/posthog-js/pull/2348) [`ac48d8f`](https://github.com/PostHog/posthog-js/commit/ac48d8fda3a4543f300ced705bce314a206cce6f) Thanks [@hpouillot](https://github.com/hpouillot)! - chore: align js syntax with package support

### Patch Changes

- Updated dependencies [[`ac48d8f`](https://github.com/PostHog/posthog-js/commit/ac48d8fda3a4543f300ced705bce314a206cce6f)]:
  - @posthog/core@1.2.0

## 5.8.8

### Patch Changes

- [#2350](https://github.com/PostHog/posthog-js/pull/2350) [`a1ae750`](https://github.com/PostHog/posthog-js/commit/a1ae750ee37fad9b91579dc38310e23e790b2fcd) Thanks [@andyzzhao](https://github.com/andyzzhao)! - feature flag local evaluation will not sort condition sets with variant overrides to the top

## 5.8.7

### Patch Changes

- fix: don't sort condition sets with variant overrides to the top - conditions are now evaluated in their original order to match server-side logic

## 5.8.6

### Patch Changes

- [#2346](https://github.com/PostHog/posthog-js/pull/2346) [`117b150`](https://github.com/PostHog/posthog-js/commit/117b15034e2740f5714b9bb249d8701c3f14c688) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: node onException autocapture safely access the exception_List

## 5.8.5

### Patch Changes

- Updated dependencies [[`da07e41`](https://github.com/PostHog/posthog-js/commit/da07e41ac2307803c302557a12b459491657a75f)]:
  - @posthog/core@1.1.0

## 5.8.4

### Patch Changes

- [#2312](https://github.com/PostHog/posthog-js/pull/2312) [`dff84c6`](https://github.com/PostHog/posthog-js/commit/dff84c6c21af9a8f4e3bfb58b4fb85ae2cbcdbc6) Thanks [@daibhin](https://github.com/daibhin)! - chore: allow PostHog exception capture to be skipped in Sentry integration

## 5.8.3

### Patch Changes

- [#2306](https://github.com/PostHog/posthog-js/pull/2306) [`30873bc`](https://github.com/PostHog/posthog-js/commit/30873bcc6ee8a46a4c2811684a24ced425ecc6fc) Thanks [@haacked](https://github.com/haacked)! - Fix memory leak when calling getAllFlags and getAllFlagsAndPayloads

## 5.8.2

### Patch Changes

- [#2285](https://github.com/PostHog/posthog-js/pull/2285) [`20c1b38`](https://github.com/PostHog/posthog-js/commit/20c1b38147242989ed805462ff87eb770843ef10) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - `getFeatureFlag` and `isFeatureEnabled` now respect the `sendFeatureFlagEvent` client option if not explicitly specified when called.

- [#2285](https://github.com/PostHog/posthog-js/pull/2285) [`20c1b38`](https://github.com/PostHog/posthog-js/commit/20c1b38147242989ed805462ff87eb770843ef10) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - The `sendFeatureFlagEvents` option for `getFeatureFlagPayload` is now marked as deprecated as it is not used.

## 5.8.1

### Patch Changes

- [#2243](https://github.com/PostHog/posthog-js/pull/2243) [`1981815`](https://github.com/PostHog/posthog-js/commit/19818159b7074098150bc79cfa2962761a14cb46) Thanks [@hpouillot](https://github.com/hpouillot)! - - fix error handling on process crash
  - fix exception flushing
- Updated dependencies [[`1981815`](https://github.com/PostHog/posthog-js/commit/19818159b7074098150bc79cfa2962761a14cb46)]:
  - @posthog/core@1.0.2

## 5.8.0

### Minor Changes

- [#2219](https://github.com/PostHog/posthog-js/pull/2219) [`44d10c4`](https://github.com/PostHog/posthog-js/commit/44d10c46c5378fa046320b7c50bd046eb1e75994) Thanks [@daibhin](https://github.com/daibhin)! - add exception rate limiter

### Patch Changes

- Updated dependencies [[`44d10c4`](https://github.com/PostHog/posthog-js/commit/44d10c46c5378fa046320b7c50bd046eb1e75994)]:
  - @posthog/core@1.0.1

## 5.7.0

### Minor Changes

- [#2218](https://github.com/PostHog/posthog-js/pull/2218) [`cfe1e94`](https://github.com/PostHog/posthog-js/commit/cfe1e9416a26919b096b0bf8a4e363f1fa448e7c) Thanks [@oliverb123](https://github.com/oliverb123)! - Added before_send function

## 5.6.0 – 2025-07-15

1. Added support for filtering feature flags with flagKeys parameter in sendFeatureFlags options

## 5.5.1 – 2025-07-15

1. wrap `InconclusiveMatchError`s in `logMsgIfDebug` for local flag evaluations on `sendFeatureFlags`

## 5.5.0 – 2025-07-10

1. feat: make the `sendFeatureFlags` parameter more declarative and ergonomic. Implementation notes below:

Modified `sendFeatureFlags` to be type `boolean | SendFeatureFlagsOptions`, (which is defined thusly)

```ts
export interface SendFeatureFlagsOptions {
  onlyEvaluateLocally?: boolean;
  personProperties?: Record<string, any>;
  groupProperties?: Record<string, Record<string, any>>;
}
```

This lets users declare (1) whether to use local evaluation, and (2) which properties to supply explicitly for that evaluation, every time they want to send feature flags. It also supports the old boolean behavior if folks don't care and would rather the SDK infer it.

Now, you can make calls like this

```ts
posthog.captureImmediate({
  distinctId: "user123",
  event: "test event",
  sendFeatureFlags: {
    onlyEvaluateLocally: true,
    personProperties: {
      plan: "premium",
    },
  },
  properties: {
    foo: "bar",
  },
});
```

or simply

```
posthog.captureImmediate({
  distinctId: "user123",
  event: "test event",
  sendFeatureFlags: true // this will still infer local evaluation if it appears to be configured, but it won't try to pull properties from the event message
  properties: {
    foo: "bar",
  },
});
```

## 5.4.0 – 2025-07-09

feat: respect local evaluation preferences with `sendFeatureFlags`; add property overrides from the event to those local computations so that the locally evaluated flags can be more accuratee. NB: this change chagnes the default behavior of `capture` and `captureImmediately` – we will now only send feature flag data along with those events if `sendFeatureFlags` is explicitly specified, instead of optimistically sending along locally evaluated flags by default.

## 5.3.1 - 2025-07-07

1. feat: decouple feature flag local evaluation from personal API keys; support decrypting remote config payloads without relying on the feature flags poller

## 5.2.1 - 2025-07-07

1. feat: add captureExceptionImmediate method on posthog client

## 5.1.1 - 2025-06-16

1. fix: Handle double-encoded JSON payloads from the remote config endpoint

## 5.1.0 - 2025-06-12

1. chore: use `/flags?v=2&config=true` instead of `/decide?v=4` for the flag evaluation backend

## 5.0.0 - 2025-06-10

### Removed

1. Remove `is_simple_flag` from `PostHogFeatureFlag` type
2. Remove `captureMode` in favor of `json` capture mode only
3. Remove deprecated `personProperties` and `groupProperties` in favor of `setPersonPropertiesForFlags` and `setGroupPropertiesForFlags`

### Breaking changes

1. feat: migrate to native fetch, Node 20+ required
2. PostHog Node now compresses messages with GZip before sending them to our servers when the runtime supports compression. This reduces network bandwidth and improves performance. Network traffic interceptors and test assertions on payloads must handle GZip decompression to inspect the data. Alternatively, you can disable compression by setting `disableCompression: true` in the client configuration during tests.

## 5.0.0-alpha.1 - 2025-04-29

### Breaking changes

1. feat: migrate to native fetch, Node 18+ required

### Added

1. rotate session id if expired after 24 hours

## 4.17.2 - 2025-05-22

1. chore: improve event prop types
2. fix: no throw in sendImmediate

## 4.17.1 - 2025-05-02

1. fix: fix imports for old node.js version

## 4.17.0 - 2025-05-02

1. fix: specific exports for edge environments

## 4.16.0 - 2025-05-01

1. chore: improve flush event

## 4.15.0 - 2025-04-30

1. chore: add immediate-mode
2. chore: better error logging when flushing events

## 4.14.0 - 2025-04-24

1. feat: Add super properties as a concept to the Node SDK

## 4.13.0 - 2025-04-21

1. feat: Add method to wait for local evaluation feature flag definitions to be loaded

## 4.12.0 – 2025-04-17

1. chore: roll out new feature flag evaluation backend to majority of customers

## 4.11.7 - 2025-04-16

1. fix: do not reference `node:` prefix as it is not supported by Next.js edge runtime

## 4.11.6 - 2025-04-15

### Fixed

1. move survey export top-level declarations

## 4.11.5 - 2025-04-14

### Fixed

1. export and declare top-level declarations for surveys

## 4.11.4 - 2025-04-14

### Fixed

1. export top-level declarations for surveys

## 4.11.3 - 2025-04-08

### Fixed

1. do not access `fs` or `readline` in when not available e.g. edge environments

## 4.11.2 - 2025-04-07

### Fixed

1. chore: bump axios to 1.8.2 (fixes [CVE-2025-27152](https://github.com/advisories/GHSA-jr5f-v2jv-69x6))

## 4.11.1 - 2025-03-28

### Fixed

1. `getFeatureFlag`, `isFeatureEnabled`, and `getAllFlagsAndPayloads` now return `undefined` if the flag is not found.

## 4.11.0 - 2025-03-28

### Added

1. `$feature_flag_called` event now includes additional properties such as `feature_flag_id`, `feature_flag_version`, `feature_flag_reason`, and `feature_flag_request_id`.

### Fixed

1. apiKey cannot be empty.

## 4.10.2 - 2025-03-06

1. Add: log error message when feature flags have computation errors.

## 4.10.1 – 2025-03-06

1. Fix: only set `platform` on PostHog exception frame properties
1. Fix: prevent fetch floods when rate-limited.

## 4.10.0 – 2025-03-06

1. Attach requestId to $feature_flag_called if present in /decide response

## 4.9.0 – 2025-03-04

1. Allow feature flags to be evaluated individually when local evaluation is not being used

## 4.8.1 – 2025-02-26

1. Supports gracefully handling quotaLimited responses from the PostHog API for feature flag evaluation

## 4.8.0 - 2025-02-26

1. Add guardrails and exponential error backoff in the feature flag local evaluation poller to prevent high rates of 401/403 traffic towards `/local_evaluation`

## 4.7.0 - 2025-02-20

### Added

1. Adds the ability to capture user feedback in LLM Observability using the `captureTraceFeedback` and `captureTraceMetric` methods.

## 4.6.0 - 2025-02-12

### Added

1. Adds ability to fetch decrypted remote config flag payloads via `getRemoteConfigPayload`

## 4.5.2 - 2025-02-12

### Fixed

1. fix: Fixed edge case where `$feature_flag_called` events were enriched with additional feature flag data when they shouldn't be.

## 4.5.1 - 2025-02-12

### Fixed

1. Do not require a `distinctId` as an argument to `captureException`

## 4.5.0 - 2025-02-06

### Added

1. Adds manual exception capture with full stack trace processing via `captureException` function
2. Adds ability to enable exception autocapture via the `enableExceptionAutocapture` init option

## 4.4.1 - 2025-01-21

- Add option privacyMode to remove input and output from LLM Observability

## 4.4.0 - 2025-01-15

Switch from rusha to native (node:crypto) sha1 implementation

## 4.3.2 - 2024-12-11

1. REVERT: Fix bug where this SDK incorrectly sent `$feature_flag_called` events with null values when using `getFeatureFlagPayload`.

## 4.3.1 - 2024-11-26

1. Fix bug where this SDK incorrectly sent `$feature_flag_called` events with null values when using `getFeatureFlagPayload`.

## 4.3.0 - 2024-11-25

1. Add Sentry v8 support to the Sentry integration

## 4.2.3 - 2024-11-21

1. fix: identify method allows passing a $set_once object

## 4.2.2 - 2024-11-18

1. fix: Shutdown will now respect the timeout and forcefully return rather than returning after the next fetch.

## 4.2.1 - 2024-10-14

1. fix: only log messages if debug is enabled

## 4.2.0 - 2024-08-26

1. Added `historicalMigration` option for use in tools that are migrating large data to PostHog

## 4.1.1 - 2024-08-20

1. Local evaluation returns correct results on `undefined/null` values

## 4.1.0 - 2024-08-14

1. chore: change host to new address.
2. chore: bump axios to 1.7.4 (fixes [CVE-2024-39338](https://github.com/advisories/GHSA-8hc4-vh64-cxmj))

## 4.0.1 - 2024-04-25

1. Prevent double JSON parsing of feature flag payloads, which would convert the payload [1] into 1.

## 4.0.0 - 2024-03-18

### Added

1. Adds a `disabled` option and the ability to change it later via `posthog.disabled = true`. Useful for disabling PostHog tracking for example in a testing environment without having complex conditional checking
2. Adds a new `featureFlagsRequestTimeoutMs` timeout parameter for feature flags which defaults to 3 seconds, updated from the default 10s for all other API calls.
3. `shutdown` takes a `shutdownTimeoutMs` param with a default of 30000 (30s). This is the time to wait for flushing events before shutting down the client. If the timeout is reached, the client will be shut down regardless of pending events.
4. Flushes will now try to flush up to `maxBatchSize` (default 100) in one go
5. Queued events are limited up to `maxQueueSize` (default 1000) and the oldest events are dropped when the limit is reached
6. Sets `User-Agent` headers with SDK name and version for RN

## Removed

1. `flushAsync` and `shutdownAsync` are removed with `flush` and `shutdown` now being the async methods.

## Changed

1. `flush` and `shutdown` now being async methods.

### Fixed

1. Fixed an issue where `shutdown` would potentially exit early if a flush was already in progress
2. Fixes some typos in types

## 4.0.0-beta.3 - 2024-03-13

1. Sets `User-Agent` headers with SDK name and version for RN

## 4.0.0-beta.2 - 2024-03-12

1. `flushAsync` and `shutdownAsync` are removed with `flush` and `shutdown` now being the async methods.
2. Fixed an issue where `shutdown` would potentially exit early if a flush was already in progress
3. Flushes will now try to flush up to `maxBatchSize` (default 100) in one go

## 4.0.0-beta.1 - 2024-03-04

1. Adds a `disabled` option and the ability to change it later via `posthog.disabled = true`. Useful for disabling PostHog tracking for example in a testing environment without having complex conditional checking
2. Fixes some typos in types
3. `shutdown` and `shutdownAsync` takes a `shutdownTimeoutMs` param with a default of 30000 (30s). This is the time to wait for flushing events before shutting down the client. If the timeout is reached, the client will be shut down regardless of pending events.
4. Adds a new `featureFlagsRequestTimeoutMs` timeout parameter for feature flags which defaults to 3 seconds, updated from the default 10s for all other API calls.

## 3.6.3 - 2024-02-15

1. fix: using `captureMode=form` won't throw an error and retry unnecessarily

## 3.6.2 - 2024-02-06

1. Swapped to `uuidv7` for unique ID generation

## 3.6.1 - 2024-01-26

1. Remove new relative date operators, combine into regular date operators

## 3.6.0 - 2024-01-18

1. Adds support for overriding the event `uuid`

## 3.5.0 - 2024-01-09

1. When local evaluation is enabled, we automatically add flag information to all events sent to PostHog, whenever possible. This makes it easier to use these events in experiments.
2. Fixes a bug where in some rare cases we may drop events when send_feature_flags is enabled on capture.

## 3.4.0 - 2024-01-09

1. Numeric property handling for feature flags now does the expected: When passed in a number, we do a numeric comparison. When passed in a string, we do a string comparison. Previously, we always did a string comparison.
2. Add support for relative date operators for local evaluation.

## 3.3.0 - 2024-01-02

1. Adds PostHogSentryIntegration to allow automatic capturing of exceptions reported via the @sentry/node package

## 3.2.1 - 2023-12-15

1. Fixes issue where a background refresh of feature flags could throw an unhandled error. It now emits to be detected by `.on('error', ...)`

## 3.2.0 - 2023-12-05

1. Fixes issues with Axios imports for non-node environments like Cloudflare workers
2. Uses the globally defined `fetch` if available, otherwise imports and uses axios as a polyfill

## 3.1.3 - 2023-10-27

1. Updates axios dependency

## 3.1.2 - 2023-08-17

1. Returns the current flag property with $feature_flag_called events, to make it easier to use in experiments

## 3.1.1 - 2023-04-26

1. Replace crypto library with pure-js rusha library which makes posthog-node work with Cloudflare Workers in Next.js edge runtime.

## 3.1.0 - 2023-04-19

1. Some small fixes to incorrect types
2. Fixed fetch compatibility by aligning error handling
3. Added two errors: PostHogFetchHttpError (non-2xx status) and PostHogFetchNetworkError (fetch network error)
4. Added .on('error', (err) => void)
5. shutdownAsync now ignores fetch errors. They should be handled with .on('error', ...) from now on.

## 3.0.0 - 2023-04-14

Breaking change:

All events by default now send the `$geoip_disable` property to disable geoip lookup in app. This is because usually we don't
want to update person properties to take the server's location.

The same now happens for feature flag requests, where we discard the IP address of the server for matching on geoip properties like city, country, continent.

To restore previous behaviour, you can set the default to False like so:

```javascript
const posthog = new PostHog(PH_API_KEY, {
  host: PH_HOST,
  disableGeoip: false,
});
```

## 2.6.0 - 2023-03-14

1. Add support for all cohorts local evaluation in feature flags.

## 2.5.4 - 2023-02-27

1. Fix error log for local evaluation of feature flags (InconclusiveMatchError(s)) to only show during debug mode.

## 2.5.3 - 2023-02-21

1. Allow passing in a distinctId to `groupIdentify()`.
2. Fix a bug with active feature flags on capture events, where non-active flags would be added to the list as well.

## 2.5.2 - 2023-02-17

1. Fix issue where properties passed to `.identify` were not set correctly

## 2.5.1 - 2023-02-16

1. Make sure shutdown waits for pending promises to resolve. Fixes a problem with using PostHog Node in serverless environments.

## 2.5.0 - 2023-02-15

1. Removes shared client from `posthog-node`, getting rid of some race condition bugs when capturing events.
2. Sets minimum version of node.js to 15

## 2.4.0 - 2023-02-02

1. Adds support for overriding timestamp of capture events

## 2.3.0 - 2023-1-26

1. uses v3 decide endpoint
2. JSON payloads will be returned with feature flags
3. Feature flags will gracefully fail and optimistically save evaluated flags if server is down

## 2.2.3 - 2022-12-01

1. Fix issues with timeouts for local evaluation requests

## 2.2.2 - 2022-11-28

1. Fix issues with timeout

## 2.2.1 - 2022-11-24

1. Add standard 10 second timeout

## 2.2.0 - 2022-11-18

1. Add support for variant overrides for feature flag local evaluation.
2. Add support for date operators in feature flag local evaluation.

## 2.1.0 - 2022-09-08

1. Swaps `unidici` for `axios` in order to support older versions of Node
2. The `fetch` implementation can be overridden as an option for those who wish to use an alternative implementation
3. Fixes the minimum Node version to >=14.17.0

## 2.0.2 - 2022-08-23

1. Removes references to `cli.js`
2. Removes default `PostHogGlobal` export, and unifies import signature for `typescript`, `commonjs` and `esm` builds.

## 2.0.1 - 2022-08-15

Breaking changes:

1. Feature flag defaults are no more. When we fail to compute any flag, we return `undefined`. All computed flags return either `true`, `false` or `String`.
2. Minimum PostHog version requirement is 1.38
3. Default polling interval for feature flags is now set at 30 seconds. If you don't want local evaluation, don't set a personal API key in the library.
4. The `callback` parameter passed as an optional last argument to most of the methods is no longer supported
5. The CLI is no longer supported

What's new:

1. You can now evaluate feature flags locally (i.e. without sending a request to your PostHog servers) by setting a personal API key, and passing in groups and person properties to `isFeatureEnabled` and `getFeatureFlag` calls.
2. Introduces a `getAllFlags` method that returns all feature flags. This is useful for when you want to seed your frontend with some initial flags, given a user ID.
