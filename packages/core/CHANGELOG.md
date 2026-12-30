# @posthog/core

## 1.75.0

### Minor Changes

- [#6411](https://github.com/PostHog/posthog-js/pull/6411) [`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30) Thanks [@haacked](https://github.com/haacked)! - Keep the properties a project's test-account filter reads on minimal `$feature_flag_called` events, from the keep list in `/flags` responses and local-evaluation definitions.
  (2026-12-30)

## 1.74.9

### Patch Changes

- [#6287](https://github.com/PostHog/posthog-js/pull/6287) [`f322412`](https://github.com/PostHog/posthog-js/commit/f322412a67e81ef60e98baa6824fa3e8f1362e9d) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect the Pixel Tablet as a tablet: `$device_type` is now `Tablet` and `$device` is `Android Tablet` instead of `Mobile` and `Android`.
  (2026-12-30)

- [#6311](https://github.com/PostHog/posthog-js/pull/6311) [`22ac0d1`](https://github.com/PostHog/posthog-js/commit/22ac0d1676966d40bfc6d2168950260cb8369a31) Thanks [@Abitamim](https://github.com/Abitamim)! - Correctly classify Windows dependencies and application folders ending in `_node_modules` in Node.js exception stack traces.
  (2026-12-30)

## 1.74.8

### Patch Changes

- [#6391](https://github.com/PostHog/posthog-js/pull/6391) [`617f2ce`](https://github.com/PostHog/posthog-js/commit/617f2ce2773123599bdf1e1a3ab4c82fb888fc2a) Thanks [@Abhist17](https://github.com/Abhist17)! - Keep refilling the exception and session replay rate limits after the system clock moves backward
  (2026-12-29)

## 1.74.7

### Patch Changes

- [#6403](https://github.com/PostHog/posthog-js/pull/6403) [`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7) Thanks [@bujnovskyf](https://github.com/bujnovskyf)! - Recognize Claude, Perplexity and Mistral crawlers and user-triggered fetchers in bot detection.
  (2026-12-29)

## 1.74.6

### Patch Changes

- [#6394](https://github.com/PostHog/posthog-js/pull/6394) [`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - fix: treat `Object.prototype` keys such as `constructor` as unknown property filter operators
  (2026-12-28)

## 1.74.5

### Patch Changes

- [#6355](https://github.com/PostHog/posthog-js/pull/6355) [`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af) Thanks [@ioannisj](https://github.com/ioannisj)! - Extend credit card redaction to Mastercard 2-series prefixes (2221-2720) and 19-digit Visa PANs, and require Luhn validation for whole-value autocapture card matches so Luhn-invalid IDs are preserved
  (2026-12-24)

## 1.74.4

### Patch Changes

- [#6285](https://github.com/PostHog/posthog-js/pull/6285) [`7948d7c`](https://github.com/PostHog/posthog-js/commit/7948d7c019189987db35dc90fe53dd0162e3fcca) Thanks [@josunghoon53](https://github.com/josunghoon53)! - Detect Microsoft Edge on iOS and Android from its `EdgiOS/` and `EdgA/` user agent markers: `$browser` now reports `Microsoft Edge` instead of `Mobile Safari` or `Chrome`, so Mobile Safari and Chrome counts drop for that traffic.
  (2026-12-23)

## 1.74.3

### Patch Changes

- [#6293](https://github.com/PostHog/posthog-js/pull/6293) [`93cdc31`](https://github.com/PostHog/posthog-js/commit/93cdc310d08e714a4494147f751985ed5379bf16) Thanks [@ayannabansal](https://github.com/ayannabansal)! - Exceptions thrown from a file whose path contains a literal % sign keep their stack trace
  (2026-12-23)

## 1.74.2

### Patch Changes

- [#6325](https://github.com/PostHog/posthog-js/pull/6325) [`a71095f`](https://github.com/PostHog/posthog-js/commit/a71095fed1e285c0f469b634ba61348d5c065440) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop bundling the unused persisted-property key list in the browser SDK, making it about 0.4 KB gzipped smaller
  (2026-12-22)

## 1.74.1

### Patch Changes

- [#6014](https://github.com/PostHog/posthog-js/pull/6014) [`6da7641`](https://github.com/PostHog/posthog-js/commit/6da76411a61fa2e0e5c9f98ab89f6875f97328f6) Thanks [@haacked](https://github.com/haacked)! - Keep `$ip`, `$cookieless_mode`, `$raw_user_agent`, `$host`, `$timezone` and `$cookieless_extra` on minimal `$feature_flag_called` events, so cookieless ingestion no longer drops them and posthog-node keeps the visitor IP its framework integrations attach.
  (2026-12-21)

- [#6016](https://github.com/PostHog/posthog-js/pull/6016) [`f6d3194`](https://github.com/PostHog/posthog-js/commit/f6d3194f8668bbcddb2f9f3cdbf8c25f96dbda71) Thanks [@haacked](https://github.com/haacked)! - Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events from client SDKs, so a flag call that starts a session no longer blanks the session's initial device properties. Minimal events marked with `$is_server: true` drop `$current_url` and these device properties, because on a server they describe the backend request. posthog-node therefore strips them unless its `isServer` option is `false`. Minimal events from every SDK drop `$pathname`.
  (2026-12-21)

## 1.74.0

### Minor Changes

- [#6238](https://github.com/PostHog/posthog-js/pull/6238) [`699453a`](https://github.com/PostHog/posthog-js/commit/699453af3fd2498a8db8e041204994d5bcc5e684) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Size `captureAi()` events against the limit PostHog names for the project, 12000000 bytes until it does, add `captureAiMaxEventBytes` to configure it, and send an AI event PostHog refuses as too large once more without its content.
  (2026-12-18)

## 1.73.8

### Patch Changes

- [#6253](https://github.com/PostHog/posthog-js/pull/6253) [`1589227`](https://github.com/PostHog/posthog-js/commit/1589227dc4f2a10145310c518744c32930b714fa) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Fix a throwing `posthog.on()` listener interrupting SDK calls such as `capture()` and skipping the remaining listeners
  (2026-12-17)

## 1.73.7

### Patch Changes

- [#6237](https://github.com/PostHog/posthog-js/pull/6237) [`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722) Thanks [@marandaneto](https://github.com/marandaneto)! - docs: explain that setPersonProperties before identify creates a billed person profile under identified_only
  (2026-12-17)
- Updated dependencies [[`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722)]:
  - @posthog/types@1.430.1

## 1.73.6

### Patch Changes

- [#6156](https://github.com/PostHog/posthog-js/pull/6156) [`26d0900`](https://github.com/PostHog/posthog-js/commit/26d0900c0970bbcc6bf4af03d02c510c8145b827) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Load feature flags and keep cached surveys when the startup remote config request fails.
  (2026-12-16)

## 1.73.5

### Patch Changes

- [#6209](https://github.com/PostHog/posthog-js/pull/6209) [`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Load the `posthog.metrics` aggregator on demand from `metrics.js`, making `array.js`, `module.js` and `main.js` about 3 KB gzipped smaller; samples recorded before it loads are queued (up to 1000), and `array.no-external.js`, `posthog-js/no-external` and the full bundles keep it bundled, while `module.slim.no-external` and lazy builds with `disable_external_dependency_loading: true` no longer send `posthog.metrics` samples unless you `import 'posthog-js/dist/metrics'` (snippet users switch to `array.no-external.js` or `array.full.js`).
  (2026-12-16)

- [#6146](https://github.com/PostHog/posthog-js/pull/6146) [`cbb0476`](https://github.com/PostHog/posthog-js/commit/cbb04764a2f3d3b684f1b6096b00df3f08521858) Thanks [@pcbeingused33](https://github.com/pcbeingused33)! - Drop a group type's cached flag properties when `group()` replaces its key, so flags are not evaluated for the new group with the old group's properties.
  (2026-12-16)

- [#6215](https://github.com/PostHog/posthog-js/pull/6215) [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Require every action property filter when a step filters the same key more than once.
  (2026-12-16)

- [#6215](https://github.com/PostHog/posthog-js/pull/6215) [`89ae477`](https://github.com/PostHog/posthog-js/commit/89ae47773a5a9e0ab8ae1c0f15c2bbdb5a3b38f3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Match `gte`, `lte`, `is_set` and `is_not_set` property filters on survey action steps.
  (2026-12-16)
- Updated dependencies [[`5b2e345`](https://github.com/PostHog/posthog-js/commit/5b2e34598b8d2b09d9fddfdc47226beff0dc3ddb)]:
  - @posthog/types@1.429.2

## 1.73.4

### Patch Changes

- [#6038](https://github.com/PostHog/posthog-js/pull/6038) [`fa886f1`](https://github.com/PostHog/posthog-js/commit/fa886f1039b55b8ab734a225eaecdf2799528693) Thanks [@phillram](https://github.com/phillram)! - Survey link questions can now hide their button with `hideButton`, so an announcement shows only its text and the close button. The button is hidden only when the link question is the survey's only question and the survey shows a close button: a web popup or the React Native survey modal. Inline web surveys keep the button.
  (2026-12-15)
- Updated dependencies [[`63a5768`](https://github.com/PostHog/posthog-js/commit/63a57686391e0092198ce9c05cb066b4c10323fa)]:
  - @posthog/types@1.429.1

## 1.73.3

### Patch Changes

- [#6177](https://github.com/PostHog/posthog-js/pull/6177) [`5f91da0`](https://github.com/PostHog/posthog-js/commit/5f91da0f5086b6e7f7892f946b3d2ef0154cbb65) Thanks [@https-shubhamsahu](https://github.com/https-shubhamsahu)! - Autocapture applies the browser's card number and SSN checks to a tapped element's text, props and capture attributes. Card numbers are cut out of text, and a prop or capture attribute that contains a card number or looks like an SSN (any 9-digit value) is no longer sent.
  (2026-12-14)

## 1.73.2

### Patch Changes

- [#6125](https://github.com/PostHog/posthog-js/pull/6125) [`63b6b58`](https://github.com/PostHog/posthog-js/commit/63b6b5802853c6e16004ebb28ae440c1c0310c6b) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Send queued events, logs, metrics and spans for up to 5 seconds when a Node.js process exits on its own without calling `shutdown()`
  (2026-12-14)

## 1.73.1

### Patch Changes

- [#6171](https://github.com/PostHog/posthog-js/pull/6171) [`f7abb30`](https://github.com/PostHog/posthog-js/commit/f7abb30436cad32cf5d1aad81131d7e033565719) Thanks [@ioannisj](https://github.com/ioannisj)! - Detect QQ Browser from its `QQBrowser/` and `MQQBrowser/` user agent markers: `$browser` now reports `QQ Browser` instead of `Chrome` (or `Mobile Safari` on iOS), so Chrome counts drop for that traffic.
  (2026-12-11)

## 1.73.0

### Minor Changes

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Keep the exception rate limiter's buckets in a `Map`, so an exception named `__proto__` counts like any other name and never reaches `Object.prototype`. A new `maxBuckets` option caps the keys with a bucket of their own, and posthog-node uses it, so exception names that come from requests can't grow memory: exceptions past the first 1000 types, or with a type longer than 200 characters, share one bucket.
  (2026-12-10)

### Patch Changes

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Send the debug IDs of Bun bundles and compiled executables with exceptions, so error tracking can use source maps uploaded with the PostHog CLI.
  (2026-12-10)

- [#5968](https://github.com/PostHog/posthog-js/pull/5968) [`8cee98d`](https://github.com/PostHog/posthog-js/commit/8cee98dcd4a60b71294fdac7db9268086c1242bb) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Parse stack frames after a multiline error message, so a line of the message, such as request input, is never read as a frame.
  (2026-12-10)

## 1.72.2

### Patch Changes

- [#6109](https://github.com/PostHog/posthog-js/pull/6109) [`8bcb037`](https://github.com/PostHog/posthog-js/commit/8bcb037ca22538355bc34224951efa411aa5ac1b) Thanks [@gantoine](https://github.com/gantoine)! - Skipping an optional survey question now records no answer (`null`) for every question type, instead of `""` for open text and `[]` for multiple choice. Blank text and empty lists no longer count as answers, so a survey dismissed or abandoned after only skipping is no longer reported as partially completed. With partial responses enabled, no in-progress `survey sent` event is sent until a question has an answer.
  (2026-12-10)

## 1.72.1

### Patch Changes

- [#6124](https://github.com/PostHog/posthog-js/pull/6124) [`318b6b9`](https://github.com/PostHog/posthog-js/commit/318b6b985b56c309da4ae24c1f99f44451115157) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce main-thread blocking when gzipping large request bodies in Firefox
  (2026-12-09)

## 1.72.0

### Minor Changes

- [#5995](https://github.com/PostHog/posthog-js/pull/5995) [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e) Thanks [@gantoine](https://github.com/gantoine)! - Add a Skip action to optional survey questions and keep Submit disabled until the question is answered. The Skip label is configurable and translatable through the new `skipButtonText` appearance field. Tests that click Submit on an unanswered optional question need to click Skip (`.form-skip` on web) instead.
  (2026-12-08)

## 1.71.5

### Patch Changes

- [#6051](https://github.com/PostHog/posthog-js/pull/6051) [`6895e24`](https://github.com/PostHog/posthog-js/commit/6895e2418716bce16100da9f3ad3443fe4d13648) Thanks [@marandaneto](https://github.com/marandaneto)! - Discard in-flight feature flag responses evaluated before `reset()` or `identify()` changed the active user.
  (2026-12-04)

## 1.71.4

### Patch Changes

- [#5996](https://github.com/PostHog/posthog-js/pull/5996) [`04aa59f`](https://github.com/PostHog/posthog-js/commit/04aa59f5129532b7681b0d1548e20cec5e151bff) Thanks [@andehen](https://github.com/andehen)! - Local flag evaluation leaves regex filters with nested repetition, such as `(a+)+`, or with more repetition than the flags service compiles, such as `\w{210}`, to the flags service instead of matching them locally.
  (2026-12-04)

## 1.71.3

### Patch Changes

- [#5886](https://github.com/PostHog/posthog-js/pull/5886) [`3b6bd14`](https://github.com/PostHog/posthog-js/commit/3b6bd1492ffc7dc92f94ce34a5df9a68ed4ccf1e) Thanks [@gesh](https://github.com/gesh)! - Add an optional `redactSecrets` step to the text sanitization options, so a caller can mask more kinds of secrets
  (2026-12-04)

## 1.71.2

### Patch Changes

- [#6046](https://github.com/PostHog/posthog-js/pull/6046) [`24f4dd4`](https://github.com/PostHog/posthog-js/commit/24f4dd413829c1ea01a37d552569a9a5af59cf1c) Thanks [@marandaneto](https://github.com/marandaneto)! - Avoid `Array.prototype.includes` in `isDistinctIdStringLike` so it works in browsers without it, such as IE11.
  (2026-12-04)

## 1.71.1

### Patch Changes

- [#6053](https://github.com/PostHog/posthog-js/pull/6053) [`acdf36a`](https://github.com/PostHog/posthog-js/commit/acdf36ab3e384d188c56905fd05260377a1d88dc) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Treat empty or unrecognized consent cookie values as pending in `isOptedOut`, deferring to `opt_out_capturing_by_default` to match the browser SDK's `ConsentManager`.
  (2026-12-04)

## 1.71.0

### Minor Changes

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - `PostHogCoreBase` merges a caller `$groups` over the registered groups on that event, the caller's key winning per group type, and `capture()` and `identify()` no longer register it; `PostHogCore` keeps its behavior
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Let SDKs on capture v1 keep only the events capture didn't accept, halve a batch after a 413, and cap batches by event bytes, through opt-in `sendBatch()` outcomes, batch byte and resend size hooks, and a hold on flushes that `shutdown()` waits out when it fits in its timeout; SDKs that don't use them are unchanged.
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add the `@posthog/core/capture-v1` entry point, the Capture V1 transport the PostHog SDKs share. It follows semver like the rest of `@posthog/core`, so an installed SDK keeps working with a newer core; `CaptureError`, `CaptureDroppedEvent`, `CaptureErrorParams` and `CaptureEndpoint` are also exported by posthog-node.
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Mark a capture v1 send whose request timed out with `timedOut` on its deferral, so an SDK can resend those events in smaller batches
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - - Accept capture options on `alias()`, `setPersonProperties()` and `unsetPersonProperties()`, apply `identify()`'s capture options to the `$set` event it sends for an already-identified user, and show an event's `options` to `before_send`
  - Fix `setPersonProperties()` ignoring a repeat call with the same properties after `before_send` dropped the earlier `$set` event or changed its distinct ID, `$set` or `$set_once`, or after that event was sent without person processing. A repeat call is now skipped only when the same properties went out on a `$set` event that processes the person (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - - Accept `sendFeatureFlagEvent` as the per-call option of `getFeatureFlag()`, `getFeatureFlagResult()` and `isFeatureEnabled()`; it takes precedence over `sendEvent`
  - Add `PostHogCoreBase`, the client core without `getFeatureFlagPayload()`, `getFeatureFlagPayloads()`, `getFeatureFlags()`, `getFeatureFlagsAndPayloads()`, `onFeatureFlag()`, `overrideFeatureFlag()`, `onFeatureFlags()` and `reloadFeatureFlagsAsync()`, so an SDK can define its own. On `PostHogCoreBase`, a flag whose variant is an empty string reads as disabled, `$active_feature_flags` lists only enabled flags, bootstrapped string payloads stay strings, `getAllFeatureFlags()` returns `undefined` until flags are cached, `$feature_flag_called` carries `$used_bootstrap_value` only for a bootstrapped flag, and `getFeatureFlag()` returns `undefined` for a flag that isn't in the loaded flags. An SDK can override `getFlagsRequestTimezone()` to send `timezone` with `/flags` requests. `PostHogCore` keeps all of these unchanged
  - `PostHogCoreBase` lets a registered or caller `$is_identified` or `$process_person_profile` win (a `null` `$process_person_profile` counts as unset; a `null` `$is_identified` stays), sends the `process_person_profile: false` capture option instead of a `$process_person_profile` property on personless events, passes a capture call's `options` on to the queued event, leaves a registered `$process_person_profile` off identity and person-update events (`$identify`, `$create_alias`, `$groupidentify`, `$set`, `$set_once`, `$merge_dangerously`) and stamps person state on `$autocapture` events; `PostHogCore` keeps its behavior
  - Add `isEnabledFlagValue()`, which tells whether a flag value is on
  - Deprecate the per-call `sendEvent` option in favor of `sendFeatureFlagEvent`
  - Fix feature flags loaded for the previous user being stored and emitted when `reset()` runs during a flag request (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - `PostHogCoreBase` lets a registered property replace the SDK's own value of the same name, fills `$lib` and `$lib_version` as a pair after the caller's properties, and lets a registered or caller `$session_id` or `$geoip_disable` win, with a per-call `disableGeoip` winning over a registered `$geoip_disable` and a caller `$geoip_disable` winning over both; `PostHogCore` keeps its behavior
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `timedOut` to `SendBatchOutcome`, which keeps the batch's events and halves the batch size for the next flush
  (2026-12-03)

### Patch Changes

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Send a capture v1 request body uncompressed when compressing it takes longer than the request timeout, instead of waiting on the compressor
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Take the capture v1 sender's token as `projectToken`, and keep reading the deprecated `apiKey` from SDK builds that still pass it
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Let an SDK with its own gzip, such as React Native's native plugin, also compress the requests core sends, such as OTLP logs, where `CompressionStream` is missing
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix `getAllFeatureFlags()` on `PostHogCore` listing a flag set only with `overrideFeatureFlag()` without its `key`
  (2026-12-03)

- [#5990](https://github.com/PostHog/posthog-js/pull/5990) [`a393b4f`](https://github.com/PostHog/posthog-js/commit/a393b4fbdc52c26321f1dfe28168a53f101a8f2e) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - - `identify()` with a whitespace-only distinct ID logs a warning and does nothing, instead of saving it as the distinct ID; `identify('')` still sends `$set` for the current user
  - Keep a registered `$cookieless_mode`, `$ignore_sent_at` or `$product_tour_id` on minimal `$feature_flag_called` events
  - Log only the type of an error a `before_send` function throws, not the error
  - Add the protected `generateEventUuid()`, which an SDK can override to choose how event uuids are made
  - `identify()` and `setPersonProperties()` no longer throw for person properties that can't be serialized, such as a `BigInt`; they skip the duplicate check instead
  - The capture v1 sender stops its compression deadline timer when the send is aborted, such as by `shutdown()`, and stamps `PostHog-Request-Timestamp` after compressing the body (2026-12-03)

## 1.70.0

### Minor Changes

- [#5819](https://github.com/PostHog/posthog-js/pull/5819) [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `personPropertyKeysKnownAbsent` and `groupPropertyKeysKnownAbsent` flag evaluation options, so local evaluation can resolve `is_not_set` and negated filters without a `/flags` request.
  (2026-12-03)

### Patch Changes

- Updated dependencies [[`af4f754`](https://github.com/PostHog/posthog-js/commit/af4f7546ff9d9aa6e980f4228b3ad8d21745c614)]:
  - @posthog/types@1.428.1

## 1.69.9

### Patch Changes

- [#5704](https://github.com/PostHog/posthog-js/pull/5704) [`69ff0d0`](https://github.com/PostHog/posthog-js/commit/69ff0d0d639aac30a0cc941650f73244e88134af) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow clearing captured exception breadcrumbs without discarding steps added after a deferred exception.
  (2026-12-01)

## 1.69.8

### Patch Changes

- [#5194](https://github.com/PostHog/posthog-js/pull/5194) [`c4fb72a`](https://github.com/PostHog/posthog-js/commit/c4fb72ab3811a016ed8bf6e8cad25628cc881bfb) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Turn session replay off when a `/flags` response returns `sessionRecording: false`, even if the cached remote config still holds a replay config
  (2026-12-01)

## 1.69.7

### Patch Changes

- [#5914](https://github.com/PostHog/posthog-js/pull/5914) [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop property, survey, action, and web experiment regex filters with nested repetition, such as `(a+)+`, from stalling event capture. Filters using these patterns no longer match, under both `regex` and `not_regex`, and log a warning.
  (2026-12-01)

## 1.69.6

### Patch Changes

- [#5930](https://github.com/PostHog/posthog-js/pull/5930) [`b000f22`](https://github.com/PostHog/posthog-js/commit/b000f22b277d2687b71d4b87de3592b42e6894b3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix event delivery stopping when the stored event queue held a malformed entry, such as `null` or an entry whose event isn't an object: those entries are now dropped with a warning, and the rest of the queue is sent
  (2026-12-01)

## 1.69.5

### Patch Changes

- [#5967](https://github.com/PostHog/posthog-js/pull/5967) [`6483da7`](https://github.com/PostHog/posthog-js/commit/6483da7af64c116dfaa17bfbba497807241cd045) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Store the session's last-activity timestamp at most once every 5 seconds instead of on every event or session id read, as the browser SDK does. posthog-js-lite writes to `localStorage` about half as often per captured event, and React Native no longer rewrites its persisted store each time `getSessionId()` is called. Sessions still expire on time.
  (2026-11-30)

## 1.69.4

### Patch Changes

- [#5762](https://github.com/PostHog/posthog-js/pull/5762) [`a030387`](https://github.com/PostHog/posthog-js/commit/a030387a755f7a1d21abc6faf3064c10ca6315c5) Thanks [@dirgaydtm](https://github.com/dirgaydtm)! - Apply the survey's `fontFamily` appearance setting to built-in React Native surveys.
  (2026-11-30)

## 1.69.3

### Patch Changes

- [#5846](https://github.com/PostHog/posthog-js/pull/5846) [`d65dde7`](https://github.com/PostHog/posthog-js/commit/d65dde750ee315a1b36dcd954b8f82f4824e53c0) Thanks [@posthog](https://github.com/apps/posthog)! - Stamp `$release_id` from `POSTHOG_RELEASE_ID` on every event, not just exceptions
  (2026-11-30)
- Updated dependencies [[`27859a5`](https://github.com/PostHog/posthog-js/commit/27859a56c775ae19eed800044149d8af8aacb50c)]:
  - @posthog/types@1.428.0

## 1.69.2

### Patch Changes

- [#5820](https://github.com/PostHog/posthog-js/pull/5820) [`2cdc70c`](https://github.com/PostHog/posthog-js/commit/2cdc70c2a454644cfb24bfaa11916cec42555977) Thanks [@TueHaulund](https://github.com/TueHaulund)! - fix: reduce main-thread work when validating native gzip output
  (2026-11-19)
- Updated dependencies [[`1016d81`](https://github.com/PostHog/posthog-js/commit/1016d81c33ba0f673d0bcc2c49a851cb0e102f52)]:
  - @posthog/types@1.427.0

## 1.69.1

### Patch Changes

- [#5696](https://github.com/PostHog/posthog-js/pull/5696) [`3000ae0`](https://github.com/PostHog/posthog-js/commit/3000ae0f01bad0e01b34b110f1f66dd43361a32c) Thanks [@marandaneto](https://github.com/marandaneto)! - Add extension hooks for context-safe feature flags and transient batch retention.
  (2026-11-18)

- [#5747](https://github.com/PostHog/posthog-js/pull/5747) [`59d9656`](https://github.com/PostHog/posthog-js/commit/59d96564102246bcc1b5ebdb36fd54091fb7ffdc) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve falsy JSON payloads in feature flag snapshots from legacy flag responses.
  (2026-11-18)

## 1.69.0

### Minor Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Export the table of per-event options and the event properties posthog-node 5.x.x reads instead, so posthog-node, `@posthog/ai` and `@posthog/mcp` share one copy.
  (2026-11-17)

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Debug mode logs an emitted event's payload through an overridable `describeDebugPayload`, so an SDK can log a summary instead. The default is unchanged.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - `PostHogFetchOptions` has an optional `redirect` field, so a custom `fetch` sees how capture asks it to handle redirects.
  (2026-11-17)

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Export `V7Generator`, so an SDK can generate v7 uuids from its own random source.
  (2026-11-17)

## 1.68.0

### Minor Changes

- [#5693](https://github.com/PostHog/posthog-js/pull/5693) [`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat failed flag evaluations as unavailable: Node `getFeatureFlag()`/`isFeatureEnabled()` return `undefined`, `getAllFlags()` omits failed keys, and no failed values or payloads are exposed.
  (2026-11-15)

## 1.67.3

### Patch Changes

- [#5538](https://github.com/PostHog/posthog-js/pull/5538) [`db28c59`](https://github.com/PostHog/posthog-js/commit/db28c5989d37aa27cb384e2e8a01a8c10fb74e87) Thanks [@andehen](https://github.com/andehen)! - Let an SDK choose the `/flags` response version it requests and how it reads it. SDKs that do not opt in keep requesting `v=2`.
  (2026-11-13)

## 1.67.2

### Patch Changes

- [#5672](https://github.com/PostHog/posthog-js/pull/5672) [`22f3f71`](https://github.com/PostHog/posthog-js/commit/22f3f7136f9f8296a86de248ad285a77fccaeadc) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix(core): summarize the keys of a non-`Error` exception in one pass, so capturing a very wide thrown object no longer takes quadratic time.
  (2026-11-12)

## 1.67.1

### Patch Changes

- [#5626](https://github.com/PostHog/posthog-js/pull/5626) [`44e6251`](https://github.com/PostHog/posthog-js/commit/44e62517c5ff4089a6c316ca4796677a4072ba30) Thanks [@luantaraschi](https://github.com/luantaraschi)! - Relative date filters in local flag evaluation no longer roll past the end of a shorter month. `1m` on March 31 now resolves to February 28, matching the flags service.
  (2026-11-10)

## 1.67.0

### Minor Changes

- [#5596](https://github.com/PostHog/posthog-js/pull/5596) [`9ffdaf6`](https://github.com/PostHog/posthog-js/commit/9ffdaf6075bfaa18de4b6a2cacc9c8fea1aac04c) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): add `instrumentRequest` and `posthogHonoMiddleware` for fetch-API servers (Hono, Bun, Deno, Next route handlers). They read `x-posthog-session-id`, wrap the request in `withContext`, open a server span that continues `traceparent` and is named by route, mark 5xx as errors, and record `http.server.request.duration` and `http.server.request.count`.

  feat(core): add `PostHogMetrics.flushCoalesced()`, a flush that callers can request once per unit of work: concurrent calls share one queued send, and it waits out a metrics backoff. (2026-11-10)

## 1.66.0

### Minor Changes

- [#5599](https://github.com/PostHog/posthog-js/pull/5599) [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): expose `traceId` and `spanId` getters on the `Span` handle, for correlating logs from other loggers with a trace without parsing `traceparent()`
  (2026-11-10)

### Patch Changes

- Updated dependencies [[`b5e9b69`](https://github.com/PostHog/posthog-js/commit/b5e9b69437837064210974577c1351be21c88ca3), [`fee9bee`](https://github.com/PostHog/posthog-js/commit/fee9bee95c7978fd81c0e2dde6d3ec8a766e7082)]:
  - @posthog/types@1.423.0

## 1.65.0

### Minor Changes

- [#5594](https://github.com/PostHog/posthog-js/pull/5594) [`bfbaff7`](https://github.com/PostHog/posthog-js/commit/bfbaff7e597428cdd6f683c78e60e651f6d2c590) Thanks [@DanielVisca](https://github.com/DanielVisca)! - feat(node): expose `traceId` and `spanId` getters on the `Span` handle, for correlating logs from other loggers with a trace without parsing `traceparent()`
  (2026-11-09)

### Patch Changes

- [#5607](https://github.com/PostHog/posthog-js/pull/5607) [`fac34e4`](https://github.com/PostHog/posthog-js/commit/fac34e4b57b8fd0bdc5acb11451891adbe53f36f) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Fix intent and payload capture bugs: a long digit run no longer drops `$mcp_intent` with a stack overflow (card redaction is otherwise unchanged), captured tool arguments are limited before they are sanitized and credential-named arguments are not walked, and `$mcp_feedback_<name>` object extras redact identifiers in keys and numbers. A parsed `__proto__` argument is still dropped, as before.
  (2026-11-09)
- Updated dependencies [[`bfbaff7`](https://github.com/PostHog/posthog-js/commit/bfbaff7e597428cdd6f683c78e60e651f6d2c590)]:
  - @posthog/types@1.422.0

## 1.64.1

### Patch Changes

- [#5545](https://github.com/PostHog/posthog-js/pull/5545) [`28fe8c0`](https://github.com/PostHog/posthog-js/commit/28fe8c0aa0577db27affcc7445ab72d2a1f6ebb2) Thanks [@onmax](https://github.com/onmax)! - Parse Node stack frames for functions named `async` without a leading parenthesis in the filename.
  (2026-11-06)

## 1.64.0

### Minor Changes

- [#5580](https://github.com/PostHog/posthog-js/pull/5580) [`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f) Thanks [@haacked](https://github.com/haacked)! - `metrics.histogram()` accepts a `bounds` option that sets the histogram's bucket boundaries, and `beforeSend` sees and can change them. The first sample of a histogram (name and unit) fixes its bounds until the client resets. A later sample with different bounds is recorded in the fixed buckets and logs a warning, and a sample with invalid bounds is dropped. The experimental `posthog.flags.request.duration` histogram now uses the bounds `[50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000]` ms, so its p50 and p95 resolve between 50ms and 5s. This changes the metric's buckets, which its experimental status allows.
  (2026-11-05)

### Patch Changes

- Updated dependencies [[`aa66d4c`](https://github.com/PostHog/posthog-js/commit/aa66d4c676a87298f26b66e36a222b49c582ed0f)]:
  - @posthog/types@1.421.0

## 1.63.2

### Patch Changes

- [#5544](https://github.com/PostHog/posthog-js/pull/5544) [`8ddb57f`](https://github.com/PostHog/posthog-js/commit/8ddb57fc895a04f92797d8f574a660659dff096b) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix tree shaking of unselected extensions and shared utilities when using the slim SDK.
  (2026-11-05)

## 1.63.1

### Patch Changes

- [#5481](https://github.com/PostHog/posthog-js/pull/5481) [`5764ddd`](https://github.com/PostHog/posthog-js/commit/5764ddda162d28d0535133658ac68486376234a6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` when the user opts in, without being read again. This fixes missing exposures from the React and React Native hooks, which read a flag once on mount.
  (2026-11-04)

## 1.63.0

### Minor Changes

- [#5473](https://github.com/PostHog/posthog-js/pull/5473) [`5c8f314`](https://github.com/PostHog/posthog-js/commit/5c8f3140d68c0bd3b437958afd1e4ced33f4f83a) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - feat: `parsePostHogCookie` and `readPostHogCookie` return the session's last activity and start timestamps
  (2026-11-03)

## 1.62.1

### Patch Changes

- [#5505](https://github.com/PostHog/posthog-js/pull/5505) [`3fbb667`](https://github.com/PostHog/posthog-js/commit/3fbb66717cd21013241fdb9b81639e2b4730ad85) Thanks [@majicmaj](https://github.com/majicmaj)! - Recognize self-declared Lightpanda headless browsers in bot detection.
  (2026-11-02)

## 1.62.0

### Minor Changes

- [#5418](https://github.com/PostHog/posthog-js/pull/5418) [`c705824`](https://github.com/PostHog/posthog-js/commit/c705824357b00a1187302224a58f478d1f652a54) Thanks [@mayteio](https://github.com/mayteio)! - `parseRetryAfterMs` takes an optional cap, so a caller can read a `Retry-After` longer than five minutes.
  (2026-10-30)

## 1.61.2

### Patch Changes

- [#5252](https://github.com/PostHog/posthog-js/pull/5252) [`503c3ea`](https://github.com/PostHog/posthog-js/commit/503c3ea1ee79d3ff8c6cce90c9e455a0455af50a) Thanks [@andehen](https://github.com/andehen)! - Document that `sendFeatureFlagEvent` is also the default for posthog-node `evaluateFlags()` snapshot reads.
  (2026-10-28)

## 1.61.1

### Patch Changes

- [#5431](https://github.com/PostHog/posthog-js/pull/5431) [`96d7ff2`](https://github.com/PostHog/posthog-js/commit/96d7ff2e394126e2bd03a2422f60b5892a85d87f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Deprecate `getFeatureFlags()`, `getFeatureFlagPayloads()` and `getFeatureFlagsAndPayloads()` in favor of `getAllFeatureFlags()`, `onFeatureFlag()` in favor of `onFeatureFlags()`, the `cb` option of `reloadFeatureFlags()` in favor of `reloadFeatureFlagsAsync()`, and `overrideFeatureFlag()` in favor of `updateFlags()`. In React Native, also deprecate the `useFeatureFlagWithPayload()` hook in favor of `useFeatureFlagResult()`. They continue to work.
  (2026-10-27)

## 1.61.0

### Minor Changes

- [#5436](https://github.com/PostHog/posthog-js/pull/5436) [`43ad061`](https://github.com/PostHog/posthog-js/commit/43ad061185c7f8b0a36ed87bb6a28214d4224e9d) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add the `projectToken` prop to `PostHogProvider` and the `projectToken` property to the client, and deprecate the `apiKey` prop and property in favor of them. `apiKey` keeps working, and `projectToken` wins when both are set.
  (2026-10-26)

## 1.60.1

### Patch Changes

- [#5354](https://github.com/PostHog/posthog-js/pull/5354) [`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back instead of returning inconsistent local regex flag results for Unicode and advanced patterns.
  (2026-10-23)

## 1.60.0

### Minor Changes

- [#5234](https://github.com/PostHog/posthog-js/pull/5234) [`1991b99`](https://github.com/PostHog/posthog-js/commit/1991b9962749653599d03b54d160368dbfc8009b) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - feat: report flags local evaluation could not resolve on `evaluateFlags()` snapshots via `unresolvedFlags`, tag reads of them with `local_evaluation_inconclusive`, and warn once about flags whose definition local evaluation does not support

  Behavior changes:
  - A condition with a filter local evaluation cannot check and a filter that does not match now resolves locally as no match, instead of falling back to a server request or staying unresolved.
  - `$feature_flag_called` events from snapshot reads report `local_evaluation_inconclusive` instead of `flag_missing` for these flags.
  - The load-time warning now also logs with `strictLocalEvaluation: true`. (2026-10-22)

## 1.59.4

### Patch Changes

- [#5365](https://github.com/PostHog/posthog-js/pull/5365) [`964e736`](https://github.com/PostHog/posthog-js/commit/964e736e0bf1649c7207b30e880828ecb8af897c) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Feature flags read before the user opts in to capturing now send `$feature_flag_called` the next time they are read after opt in.
  (2026-10-22)

## 1.59.3

### Patch Changes

- [#5350](https://github.com/PostHog/posthog-js/pull/5350) [`17260e5`](https://github.com/PostHog/posthog-js/commit/17260e501d6ae4b2fae17a2822c6a2f6d4addfe4) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back from local flag evaluation when a required property value is undefined.
  (2026-10-21)

## 1.59.2

### Patch Changes

- [#5307](https://github.com/PostHog/posthog-js/pull/5307) [`189da75`](https://github.com/PostHog/posthog-js/commit/189da75c7a52b319843a13405c1343565f0d4e25) Thanks [@quotentiroler](https://github.com/quotentiroler)! - Local flag evaluation now matches a null property with string operators like the flags service, so negated operators such as `not_icontains` match instead of failing.
  (2026-10-21)

## 1.59.1

### Patch Changes

- [#5300](https://github.com/PostHog/posthog-js/pull/5300) [`09d4ba2`](https://github.com/PostHog/posthog-js/commit/09d4ba28c41b7183c49e74376ea25b5e9219c2c3) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Capture the Freebuff click identifier (`bfcid`) as a campaign parameter, so it is set on events and as `$initial_bfcid` like every other ad click ID.
  (2026-10-14)

## 1.59.0

### Minor Changes

- [#5291](https://github.com/PostHog/posthog-js/pull/5291) [`7c10169`](https://github.com/PostHog/posthog-js/commit/7c10169546b1fcfcfff74d05d8d80ba1913b3543) Thanks [@DanielVisca](https://github.com/DanielVisca)! - Attach trace exemplars to metrics recorded inside sampled spans.
  (2026-10-13)

### Patch Changes

- Updated dependencies [[`7c10169`](https://github.com/PostHog/posthog-js/commit/7c10169546b1fcfcfff74d05d8d80ba1913b3543)]:
  - @posthog/types@1.416.0

## 1.58.1

### Patch Changes

- [#5281](https://github.com/PostHog/posthog-js/pull/5281) [`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `before_send` callback types to accept non-null events while still allowing `null` returns to drop events.
  (2026-10-12)
- Updated dependencies [[`8f2d581`](https://github.com/PostHog/posthog-js/commit/8f2d5818a160040444807a7fc640aabd1ed324f5)]:
  - @posthog/types@1.415.3

## 1.58.0

### Minor Changes

- [#5257](https://github.com/PostHog/posthog-js/pull/5257) [`2788b40`](https://github.com/PostHog/posthog-js/commit/2788b409d1649e3e2a901e86b4f60cfb8839dc57) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Change properties passed to `capture()` and the other event methods to override SDK context properties such as `$app_version`, `$os_name` and `$lib`, matching posthog-js and posthog-android
  (2026-10-10)

## 1.57.4

### Patch Changes

- [#5258](https://github.com/PostHog/posthog-js/pull/5258) [`429b5b2`](https://github.com/PostHog/posthog-js/commit/429b5b20770ae5b28b54db2ba52fa3443d4047a0) Thanks [@hpouillot](https://github.com/hpouillot)! - Recognize native bundler debug IDs and build-time error tracking release IDs.
  (2026-10-09)

## 1.57.3

### Patch Changes

- [#5254](https://github.com/PostHog/posthog-js/pull/5254) [`2dd9878`](https://github.com/PostHog/posthog-js/commit/2dd9878a72657d3e5dc3f723798a4cbced339604) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop keeping `$react_native_version` on minimal `$feature_flag_called` events
  (2026-10-08)

## 1.57.2

### Patch Changes

- [#5162](https://github.com/PostHog/posthog-js/pull/5162) [`3132998`](https://github.com/PostHog/posthog-js/commit/31329989b12896eed051af91f7269c0db28f775c) Thanks [@pauldambra](https://github.com/pauldambra)! - Sanitize each tool response once instead of twice, and replace image, audio and binary blocks before the scan, so tool calls with large results cost less CPU. Redact PostHog tokens that URL field decoding exposes.
  (2026-10-07)

## 1.57.1

### Patch Changes

- [#5209](https://github.com/PostHog/posthog-js/pull/5209) [`ff7582a`](https://github.com/PostHog/posthog-js/commit/ff7582aa771c0e0388b2f7ef79ef1a775fe4db15) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix `Unable to resolve module @posthog/core/surveys` when bundling posthog-react-native on React Native 0.71–0.78 without Metro package exports. posthog-react-native 4.47.0 and later also pick up the fix by updating `@posthog/core`.
  (2026-10-07)

## 1.57.0

### Minor Changes

- [#5191](https://github.com/PostHog/posthog-js/pull/5191) [`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938) Thanks [@gesh](https://github.com/gesh)! - Capture WebMCP tool intent and model metadata by default.
  (2026-10-06)

### Patch Changes

- Updated dependencies [[`6cd5496`](https://github.com/PostHog/posthog-js/commit/6cd54960354ec66c2dd7932fadac9c9cf308d938)]:
  - @posthog/types@1.415.0

## 1.56.1

### Patch Changes

- [#5206](https://github.com/PostHog/posthog-js/pull/5206) [`432329b`](https://github.com/PostHog/posthog-js/commit/432329b9a3b25e327d053c94d0a1961e5dec29f4) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep `$react_native_version` on minimal `$feature_flag_called` events
  (2026-10-05)

## 1.56.0

### Minor Changes

- [#5083](https://github.com/PostHog/posthog-js/pull/5083) [`d576bec`](https://github.com/PostHog/posthog-js/commit/d576bec7660dd6dd7ec11089fc40c5974c12cebb) Thanks [@61465](https://github.com/61465)! - Opt-in WebView bot heuristic for #2921.
  - `posthog-js/customizations` exports a new `isLikelyWebViewBot(ua)` helper that flags the UA pattern described in #2921 (a `Chrome/...` token without the usual `AppleWebKit/*` + `Safari/*` co-markers that real Chrome always sends). Wire it into `before_send` to tag or drop the matching events — see `isLikelyWebViewBot` JSDoc for a usage example. Default SDK behaviour is unchanged; the helper is tree-shaken out unless you import it.
  - `@posthog/core` keeps `isBlockedUA` and `DEFAULT_BLOCKED_UA_STRS` byte-for-byte compatible, and gains session-level memoisation of `isBlockedUA` results keyed on `(ua, customBlockedUserAgents)`, so repeat calls within the same session are O(1). (2026-10-05)

## 1.55.3

### Patch Changes

- [#5046](https://github.com/PostHog/posthog-js/pull/5046) [`c360da1`](https://github.com/PostHog/posthog-js/commit/c360da1e93ba7fc04eea7cc4f96dd9782dd931a7) Thanks [@luke-belton](https://github.com/luke-belton)! - Capture the OpenAI Ads click identifier (`oppref`) as a campaign parameter, so it is set on events and as `$initial_oppref` like every other ad click ID.
  (2026-10-01)

## 1.55.2

### Patch Changes

- [#5078](https://github.com/PostHog/posthog-js/pull/5078) [`f4704ac`](https://github.com/PostHog/posthog-js/commit/f4704ac317abd11ff6a98d3ea375335e329676f1) Thanks [@rubychilds](https://github.com/rubychilds)! - Honor `filters.holdout` during local feature flag evaluation. A user in an experiment holdout now receives the `holdout-<id>` variant instead of being bucketed into a regular variant, matching how the server evaluates the same flag. The holdout is resolved before the release conditions, so a held-out user never reaches the flag's targeting — including when those conditions would have excluded them, so `isFeatureEnabled` can return true where it previously returned false. Experiments with an active holdout will see variant assignment change for the held-out share of traffic on upgrade, bringing locally evaluated assignments in line with server-evaluated ones.
  (2026-09-23)

## 1.55.1

### Patch Changes

- [#5018](https://github.com/PostHog/posthog-js/pull/5018) [`9cd8ebd`](https://github.com/PostHog/posthog-js/commit/9cd8ebd0ce025a36af999a5f3e8f7fe647f85431) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop dropping long spans that end: `maxSpanAgeMs` now evicts spans only once `maxLiveSpans` is reached, so a span that runs past the age limit and then ends is exported, and its children are no longer orphaned.
  (2026-09-21)

- [#4800](https://github.com/PostHog/posthog-js/pull/4800) [`aad7464`](https://github.com/PostHog/posthog-js/commit/aad7464894ef8ebd57e293929af9917caf9f4df7) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect the definitions response's `property_matching_version` during local feature flag evaluation. Version 2 uses explicit boolean/string equality and per-member array matching, while missing or other versions retain service legacy matching (including empty-array truthiness). Preserve the version in Node definition caches and Convex persisted definitions, and propagate it through person, group, cohort and dependency evaluation without mixing snapshots during reloads. Existing numeric ambiguity fallback and SemVer parsing policies are unchanged.
  (2026-09-21)
- Updated dependencies [[`9cd8ebd`](https://github.com/PostHog/posthog-js/commit/9cd8ebd0ce025a36af999a5f3e8f7fe647f85431)]:
  - @posthog/types@1.412.3

## 1.55.0

### Minor Changes

- [#4904](https://github.com/PostHog/posthog-js/pull/4904) [`5cfec8b`](https://github.com/PostHog/posthog-js/commit/5cfec8bdc3f1311fab0c1fa8a5b248f4f8b0fba9) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Support partial survey responses and persistent resume in React Native, moving surveys toward feature parity across SDKs.
  (2026-09-18)

## 1.54.5

### Patch Changes

- [#5012](https://github.com/PostHog/posthog-js/pull/5012) [`5c12a4c`](https://github.com/PostHog/posthog-js/commit/5c12a4c98f0131b9be53c2e105937f2e05ba3bde) Thanks [@yoarajota](https://github.com/yoarajota)! - Coerce survey and product tour property filter values to strings before matching, so a numeric filter value from the `/surveys` response no longer throws in `icontains`/`not_icontains`
  (2026-09-18)

## 1.54.4

### Patch Changes

- [#4977](https://github.com/PostHog/posthog-js/pull/4977) [`0257a29`](https://github.com/PostHog/posthog-js/commit/0257a295e552b1b68ef9f92f05ba853a188e38d0) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Share survey choice and question shuffling between web and React Native through surveys core. Use Fisher-Yates for web questions, preserve Other-last choice ordering, and avoid mutating configured choices.
  (2026-09-17)

## 1.54.3

### Patch Changes

- [#5005](https://github.com/PostHog/posthog-js/pull/5005) [`6545d3f`](https://github.com/PostHog/posthog-js/commit/6545d3f059131774678643eb638e35564575e25a) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix declaration source mappings for DOMExceptionCoercer.
  (2026-09-17)

## 1.54.2

### Patch Changes

- [#4885](https://github.com/PostHog/posthog-js/pull/4885) [`39a8980`](https://github.com/PostHog/posthog-js/commit/39a89801877f684b599550ae2fc944fec347e042) Thanks [@decknamec](https://github.com/decknamec)! - Server-side feature flags now resolve in posthog-node and posthog-edge even when a proxy rewrites the request's `User-Agent`. Flags restricted to the `client` runtime now resolve to `undefined` in these SDKs, where a rewritten `User-Agent` previously let them through.
  (2026-09-15)

## 1.54.1

### Patch Changes

- [#4941](https://github.com/PostHog/posthog-js/pull/4941) [`07c1045`](https://github.com/PostHog/posthog-js/commit/07c10451f3068abb164d8036b0731a391574455f) Thanks [@marandaneto](https://github.com/marandaneto)! - Capture causes and AggregateError members with relationship metadata and individual stacks, limiting output to 50 entries and 1,000 member inspections.
  (2026-09-15)

## 1.54.0

### Minor Changes

- [#4954](https://github.com/PostHog/posthog-js/pull/4954) [`3c68c08`](https://github.com/PostHog/posthog-js/commit/3c68c083dea604ee440db4c5a4f193f0947159bb) Thanks [@marandaneto](https://github.com/marandaneto)! - Export the shared Retry-After parser with safe integer caps, GMT HTTP-date handling and rejection of non-HTTP dates.
  (2026-09-14)

## 1.53.3

### Patch Changes

- [#4922](https://github.com/PostHog/posthog-js/pull/4922) [`3786cff`](https://github.com/PostHog/posthog-js/commit/3786cff3b92a0276f5dc6a0f0cdacdc0e3f76e78) Thanks [@Mnigos](https://github.com/Mnigos)! - Require final 2xx responses for successful writes while preserving immediate-call error handling.
  (2026-09-14)

## 1.53.2

### Patch Changes

- [#4899](https://github.com/PostHog/posthog-js/pull/4899) [`18ae6bb`](https://github.com/PostHog/posthog-js/commit/18ae6bba2c46f5e9ac2708ac7800f1c24774e628) Thanks [@marandaneto](https://github.com/marandaneto)! - Share the trySafe utility through @posthog/core.
  (2026-09-11)

## 1.53.1

### Patch Changes

- [#4908](https://github.com/PostHog/posthog-js/pull/4908) [`4a3c74b`](https://github.com/PostHog/posthog-js/commit/4a3c74bff482ad626e769ff8c8ad51353b0509cd) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Child spans now share their parent's clock, so a child no longer appears to start before or end after its parent by up to a millisecond, or by more when the system clock is adjusted mid-trace.
  (2026-09-11)

## 1.53.0

### Minor Changes

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add experimental distributed tracing to `posthog-node`: `startSpan`, `withSpan` and `getActiveSpan` record spans against a new `traces` client option. A service with tracing off still forwards an inbound `traceparent`, including from spans nested inside the one that received it, so a distributed trace is not severed. A `traceparent` may be passed as the one-element array `req.headersDistinct` gives. A `beforeSpanSend` hook sees every span before it is exported and may edit or drop it, and `maxAttributesPerSpan`, `maxEventsPerSpan`, `maxAttributeValueLength`, `maxLiveSpans` and `maxSpanAgeMs` bound what a single span and a single process may hold.
  (2026-09-10)

### Patch Changes

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Cap the retry delay for log exports at 30 seconds, the ceiling the logs contract states. It previously doubled to 64 times the flush interval — 192s on web, 640s on React Native — so a log export now resumes within 30 seconds of a failing endpoint recovering, at the cost of more retry requests while that endpoint is down.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Keep backing off a failing log flush while new records arrive, instead of the next record resetting the retry to the flush interval.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop a throwing getter in `metrics.resourceAttributes` from breaking every metrics export — the key is recorded as `[Unserializable]` instead.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Honor `Retry-After` when the ingestion endpoint refuses a logs or metrics batch, instead of retrying on the SDK's own schedule alone. A refusal naming a longer wait extends the one being served, up to five minutes from when it started. Retry delays now carry jitter so clients refused together do not return together, and metrics backs off exponentially across consecutive failures rather than retrying on a fixed interval.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Logs and metrics now always send `service.name` and `telemetry.sdk.*`, even when a `resourceAttributes` value is too large to encode in full. Previously that value could crowd them out, and the records reached PostHog with no service attribution.
  (2026-09-10)

- [#4579](https://github.com/PostHog/posthog-js/pull/4579) [`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop sending logs and metrics batches over 10 MiB, or too large to serialize at all, instead of spending a request to discover the endpoint refuses them.
  (2026-09-10)
- Updated dependencies [[`19e78cc`](https://github.com/PostHog/posthog-js/commit/19e78cc821b80ad2564a921344d9d63cdc58939c)]:
  - @posthog/types@1.411.0

## 1.52.2

### Patch Changes

- [#4887](https://github.com/PostHog/posthog-js/pull/4887) [`0da006c`](https://github.com/PostHog/posthog-js/commit/0da006c5eb53630c7fc7d63151fc6632d6dd49e0) Thanks [@posthog](https://github.com/apps/posthog)! - Error tracking no longer counts an injected script as your own code. A stack frame is `in_app` only when its filename names a script your app was served — `http(s)`, `file`, `blob`, `app`, `capacitor`, `ionic`, a bundler scheme, or a bare path. A frame served over any other scheme, such as an in-app browser bridge on `iabjs://` or an extension content script on `chrome-extension://`, is kept for context but no longer groups the issue under your code.
  (2026-09-10)

## 1.52.1

### Patch Changes

- [#4880](https://github.com/PostHog/posthog-js/pull/4880) [`412c97c`](https://github.com/PostHog/posthog-js/commit/412c97ccf43b525e5a12606ba049eab14c440ed0) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix recording package exports, native ESM loading, and strict TypeScript 4.7 consumer compatibility.
  (2026-09-10)

## 1.52.0

### Minor Changes

- [#4869](https://github.com/PostHog/posthog-js/pull/4869) [`891eefa`](https://github.com/PostHog/posthog-js/commit/891eefa06b73e2259845e625769161ae4a762fd7) Thanks [@robbie-c](https://github.com/robbie-c)! - Add a shared isUrl helper for HTTP(S) URLs and explicit relative paths.
  (2026-09-09)

### Patch Changes

- Updated dependencies [[`891eefa`](https://github.com/PostHog/posthog-js/commit/891eefa06b73e2259845e625769161ae4a762fd7)]:
  - @posthog/types@1.409.4

## 1.51.2

### Patch Changes

- [#4859](https://github.com/PostHog/posthog-js/pull/4859) [`c356c81`](https://github.com/PostHog/posthog-js/commit/c356c819e2dd632fad6db5fcea09050a565d3749) Thanks [@marandaneto](https://github.com/marandaneto)! - Include the root license and attribution notices in the published core package.
  (2026-09-09)

## 1.51.1

### Patch Changes

- [#4798](https://github.com/PostHog/posthog-js/pull/4798) [`4358915`](https://github.com/PostHog/posthog-js/commit/4358915f3c5dbad364cb9752a3b0b9473b19a3dd) Thanks [@posthog](https://github.com/apps/posthog)! - fix(error-tracking): collapse repeated frame cycles in parsed stack traces to reduce grouping differences caused by recursion depth, while preserving distinct throw locations
  (2026-09-09)

## 1.51.0

### Minor Changes

- [#4809](https://github.com/PostHog/posthog-js/pull/4809) [`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d) Thanks [@marandaneto](https://github.com/marandaneto)! - Add best-effort in-app browser attribution using `$webview_app` and `$webview_app_version`, without changing existing `$browser` or `$browser_version` values. Detect explicit user-agent markers for Facebook, Facebook Lite, Messenger, Instagram, Threads, LinkedIn, Twitter, TikTok, WhatsApp, Snapchat, WeChat, LINE, Google, Bing, Pinterest, Naver, and KakaoTalk. Unknown apps and versions are omitted; missing markers do not imply a standalone browser.
  (2026-09-07)

## 1.50.6

### Patch Changes

- [#4785](https://github.com/PostHog/posthog-js/pull/4785) [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify feature flag return-value terminology across SDK APIs. A `false` value is a conclusive off evaluation, while `undefined` means no evaluation is available. Remote evaluation omits globally inactive flags, whereas backend local evaluation can resolve cached inactive definitions to `false`.
  (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829), [`5e74132`](https://github.com/PostHog/posthog-js/commit/5e74132a76a32d5df9c6706dddf1597c748061d2)]:
  - @posthog/types@1.409.1

## 1.50.5

### Patch Changes

- [#4782](https://github.com/PostHog/posthog-js/pull/4782) [`b64b113`](https://github.com/PostHog/posthog-js/commit/b64b1135ce377360075cfdbaf8e0a74b46330116) Thanks [@posthog](https://github.com/apps/posthog)! - Stop counting stack frames that have no filename (in-app browser bridge scripts and other code the runtime reports without a script URL) as in-app code.
  (2026-09-04)
- Updated dependencies [[`426e1fd`](https://github.com/PostHog/posthog-js/commit/426e1fd6c001c030e5753d0d25a0bdb9adc99448)]:
  - @posthog/types@1.409.0

## 1.50.4

### Patch Changes

- [#4759](https://github.com/PostHog/posthog-js/pull/4759) [`c475070`](https://github.com/PostHog/posthog-js/commit/c47507068cd8156334afb3c48758a1b92d590f99) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve explicitly false feature flag values supplied through bootstrap configuration.
  (2026-09-03)

## 1.50.3

### Patch Changes

- [#4753](https://github.com/PostHog/posthog-js/pull/4753) [`dbbb58e`](https://github.com/PostHog/posthog-js/commit/dbbb58e286db3762673f71995a8aeea89aa44123) Thanks [@Ashishjob](https://github.com/Ashishjob)! - Fix `clampToRange` discarding a valid fallback value of `0`. It used `fallbackValue || max`, so a `0` fallback (a legitimate value) was treated as absent and replaced by `max`; it now uses `??` so `0` is honored.
  (2026-09-03)
- Updated dependencies [[`41ed3af`](https://github.com/PostHog/posthog-js/commit/41ed3af41c1a98776d1686caf4e58875f95b0847)]:
  - @posthog/types@1.408.1

## 1.50.2

### Patch Changes

- [#4727](https://github.com/PostHog/posthog-js/pull/4727) [`ec9354c`](https://github.com/PostHog/posthog-js/commit/ec9354c367e70dde8ba98c60761f8d462b78b430) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Drop attributes with an empty key from exported logs and metrics instead of sending them. OTLP requires a non-empty key, and the server stored one verbatim, where it appeared as a nameless attribute that filters could not match.
  (2026-09-01)

## 1.50.1

### Patch Changes

- [#4710](https://github.com/PostHog/posthog-js/pull/4710) [`e87820a`](https://github.com/PostHog/posthog-js/commit/e87820a84d9a402b7db9b1c31c966e8028d0d65a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `os.name` and `os.version` resource attributes to logs from the browser SDK, overridable via `logs.resourceAttributes`
  (2026-09-01)

## 1.50.0

### Minor Changes

- [#4663](https://github.com/PostHog/posthog-js/pull/4663) [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect the Claude, Codex, and ChatGPT apps from their user agent markers: `$browser` now reports the app name instead of `Chrome`.

  ChatGPT versions its apps differently per platform, so its `$browser_version` is not comparable across platforms. (2026-09-01)

### Patch Changes

- [#4661](https://github.com/PostHog/posthog-js/pull/4661) [`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b) Thanks [@marandaneto](https://github.com/marandaneto)! - Match local feature flag string operators, exact-value coercion, and JSON stringification with the flags service.
  (2026-09-01)

- [#4708](https://github.com/PostHog/posthog-js/pull/4708) [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Change `bigint` attributes on logs, metrics and spans to send as an int64 rather than as a string.
  (2026-09-01)

## 1.49.2

### Patch Changes

- [#4626](https://github.com/PostHog/posthog-js/pull/4626) [`3c650a1`](https://github.com/PostHog/posthog-js/commit/3c650a15f1d3eaf5add26b7e4c33cf4286af75f4) Thanks [@nandinitiw](https://github.com/nandinitiw)! - Re-translate popover surveys when the display language changes while the survey is on screen, either from a browser `languagechange` event or from `identify()` updating the `language` person property. In-progress answers are preserved. `$survey_questions[].question` and `$survey_language` on `survey sent` / `survey dismissed` now report the text and language the user saw when they answered, not the language active when the event fired. Feedback-button (widget) surveys are unchanged.
  (2026-08-28)

## 1.49.1

### Patch Changes

- [#4636](https://github.com/PostHog/posthog-js/pull/4636) [`74ff567`](https://github.com/PostHog/posthog-js/commit/74ff567fa5c065f3e30c007c7a5155d2c7f1cee7) Thanks [@yfwmaniish](https://github.com/yfwmaniish)! - Narrow the `pinterest` entry in the bot-detection blocklist to `pinterestbot`, so real users on Pinterest's in-app browser (whose UA also contains the substring `pinterest`) are no longer misclassified as bots and silently excluded from analytics. The crawler's other UA variant remains covered by the existing generic `bot.htm` entry, so no bot-detection coverage is lost.
  (2026-08-27)

## 1.49.0

### Minor Changes

- [#4036](https://github.com/PostHog/posthog-js/pull/4036) [`718beee`](https://github.com/PostHog/posthog-js/commit/718beee86aa31026beef9af2c13b049e9b847721) Thanks [@emmayusufu](https://github.com/emmayusufu)! - Add `capturedAt` to `PostHogLogs.captureLog()` for stamping a record with the time and context of when the event occurred, and `PostHogLogs.clearQueue()` for dropping every queued record
  (2026-08-27)

### Patch Changes

- [#4653](https://github.com/PostHog/posthog-js/pull/4653) [`712223a`](https://github.com/PostHog/posthog-js/commit/712223a8ffb43dd28cc78059301ff607021bc6be) Thanks [@posthog](https://github.com/apps/posthog)! - Fix request timeouts never firing on pages where a browser extension makes `Error.prototype.name` non-writable
  (2026-08-27)

## 1.48.12

### Patch Changes

- [#4616](https://github.com/PostHog/posthog-js/pull/4616) [`7902e44`](https://github.com/PostHog/posthog-js/commit/7902e445d0a66b93bd4c7febce04cdf8836ea86b) Thanks [@shahidrogers](https://github.com/shahidrogers)! - Stop crashing when the environment's `Math.random()` misbehaves. The vendored UUIDv7 generator builds its random fields from a `Math.random()`-based `nextUint32()`, and a nonconformant implementation that returns a value of 1 or greater, or NaN, pushed those fields out of range, so `fromFieldsV7` threw `RangeError: invalid field value` on every event captured. On React Native this is not hypothetical: Hermes implements `Math.random` with C++ `std::uniform_real_distribution`, which is documented to occasionally return its upper bound, and affected Android devices crash-looped on startup during the SDK's internal event-queue flush — a path applications cannot wrap in a try/catch. `nextUint32()` now clamps its result to a valid unsigned 32-bit integer (`>>> 0`), so a bad random value degrades UUID entropy for that id instead of taking the app down; the timestamp bits are untouched and generated ids remain spec-valid UUIDv7.
  (2026-08-27)

- [#4651](https://github.com/PostHog/posthog-js/pull/4651) [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat omitted local evaluation properties as inconclusive for `is_not_set`.
  (2026-08-27)

## 1.48.11

### Patch Changes

- [#4610](https://github.com/PostHog/posthog-js/pull/4610) [`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74) Thanks [@marandaneto](https://github.com/marandaneto)! - Share feature flag matching, hashing, variant, and payload evaluation helpers across the Node.js and Convex SDKs without changing their runtime-specific SemVer behavior.
  (2026-08-25)

- [#4611](https://github.com/PostHog/posthog-js/pull/4611) [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12) Thanks [@marandaneto](https://github.com/marandaneto)! - Share survey property matching between the browser and React Native SDKs while preserving their existing missing-value behavior.
  (2026-08-25)

## 1.48.10

### Patch Changes

- [#4623](https://github.com/PostHog/posthog-js/pull/4623) [`be299df`](https://github.com/PostHog/posthog-js/commit/be299dff71d2cf0c955efff1ca0b9cadc3b64713) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix buffered logs being dropped instead of retried after HTTP 408, 429 or 5xx
  (2026-08-24)

## 1.48.9

### Patch Changes

- [#4614](https://github.com/PostHog/posthog-js/pull/4614) [`3593c43`](https://github.com/PostHog/posthog-js/commit/3593c43e98269cbe0bc18e697d38b8c862419b09) Thanks [@iamomiid](https://github.com/iamomiid)! - The Node SDK now sends the raw gzip bytes as the request body instead of wrapping them in a `Blob`. On Node 24.16 and later, reading a `Blob` request body leaks a native `BlobReader` that is never released, so a service calling `capture()` and `flush()` once per request grew by roughly 2.3 KB of heap per event and never gave it back. This completes the work in #4423: switching to `node:zlib` removed the compression-time Blob reads, but the body itself was still a Blob and still got read once per request. Compression behaviour, headers and the wire format are unchanged, and the edge build keeps using `CompressionStream`.
  (2026-08-24)

## 1.48.8

### Patch Changes

- [#4581](https://github.com/PostHog/posthog-js/pull/4581) [`556d235`](https://github.com/PostHog/posthog-js/commit/556d23503a0409b455b4e77334624db583effbd0) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix `reloadFeatureFlags` and `reloadFeatureFlagsAsync` returning flags evaluated before the caller's most recent identity or person-property change when several reloads overlap, and stop overlapping reloads from skipping the remote config refresh
  (2026-08-21)

## 1.48.7

### Patch Changes

- [#4583](https://github.com/PostHog/posthog-js/pull/4583) [`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix logs and metrics being silently dropped when an attribute holds a very large integer, a function, a symbol, a sparse array, or a truncated emoji.
  Cap log and metric attributes at 20 levels of nesting, 1,000 entries per object and 10,000 values in total, marking anything beyond as `[Truncated]`.
  Type `OtlpAnyValue.intValue` as `string | number` — code reading that field must handle both. (2026-08-21)
- Updated dependencies [[`6322f09`](https://github.com/PostHog/posthog-js/commit/6322f09922270e9d1562bacf0e602e76d238d395)]:
  - @posthog/types@1.405.1

## 1.48.6

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)

- [#4582](https://github.com/PostHog/posthog-js/pull/4582) [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Stop building a stack frame for a `window.onerror` report that carries no code position, such as the `ResizeObserver` loop warning. The frame named the document URL rather than a script, so no source map could resolve it. These exceptions now arrive with no stack trace.
  (2026-08-20)

## 1.48.5

### Patch Changes

- [#4572](https://github.com/PostHog/posthog-js/pull/4572) [`9701637`](https://github.com/PostHog/posthog-js/commit/9701637b359859f69d8c876838241ed90ccbfa99) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Stop counting Chromium `<anonymous>` stack frames (extension-injected, devtools or string-evaluated code) as in-app code.
  (2026-08-19)

## 1.48.4

### Patch Changes

- [#4558](https://github.com/PostHog/posthog-js/pull/4558) [`3f9ba71`](https://github.com/PostHog/posthog-js/commit/3f9ba71c50aa106e82d54f2e8f176fde9a4d54a2) Thanks [@posthog](https://github.com/apps/posthog)! - Fall back to the synthetic exception stack when a captured `Error` has no stack, so frameless failures (such as a Firefox network `fetch` `TypeError`) keep their call-site frames and group per call site instead of merging into one issue.
  (2026-08-19)

## 1.48.3

### Patch Changes

- [#4549](https://github.com/PostHog/posthog-js/pull/4549) [`0599fe0`](https://github.com/PostHog/posthog-js/commit/0599fe051e86a1df76f34952a650fb004ade0479) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Recognise Firefox and Safari extension frames when filtering extension exceptions, and stop counting Safari's masked `webkit-masked-url://` frames as in-app code.
  (2026-08-18)

## 1.48.2

### Patch Changes

- [#4413](https://github.com/PostHog/posthog-js/pull/4413) [`7b61aa4`](https://github.com/PostHog/posthog-js/commit/7b61aa45cda28e3a4facfa179d7d3146ff3a81a4) Thanks [@posthog](https://github.com/apps/posthog)! - Fix error tracking coercion reporting the wrong exception type for non-`Error` objects (e.g. `TypeError`, `ReferenceError`) that are thrown by browser extensions or other cross-realm code. Previously these always reported as type `Error`, burying the real type in the message string. Also fixed a local `isError` helper shadowing the more robust cross-realm-aware implementation, which caused some errors thrown from iframes or extension isolated worlds to be misclassified.
  (2026-08-17)

## 1.48.1

### Patch Changes

- [#4521](https://github.com/PostHog/posthog-js/pull/4521) [`0a0206f`](https://github.com/PostHog/posthog-js/commit/0a0206f907f4b58dc28f36aa1fc441b55c489faf) Thanks [@marandaneto](https://github.com/marandaneto)! - Normalize capture timestamp overrides to equivalent UTC ISO strings in the browser and Node.js SDKs and shared core.
  (2026-08-14)
- Updated dependencies [[`eb05237`](https://github.com/PostHog/posthog-js/commit/eb0523729c4f989663a38d3ce9d0e61d4f262ee1)]:
  - @posthog/types@1.404.1

## 1.48.0

### Minor Changes

- [#4289](https://github.com/PostHog/posthog-js/pull/4289) [`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f) Thanks [@carlos-marchal-ph](https://github.com/carlos-marchal-ph)! - Public beta `captureAi()` / `captureAiImmediate()`: AI events on a dedicated isolated endpoint with the event UUID returned. New `enableFullAiCapture` option replaces the internal `_useAiLane` / `_enableMultimodalCapture`; wrappers route through the AI endpoint and skip redaction/truncation when set (privacy mode still wins).
  (2026-08-13)

### Patch Changes

- Updated dependencies [[`b2c6830`](https://github.com/PostHog/posthog-js/commit/b2c683051fae7da40be872666a3e8cadf958f804)]:
  - @posthog/types@1.403.1

## 1.47.1

### Patch Changes

- [#4506](https://github.com/PostHog/posthog-js/pull/4506) [`a77115b`](https://github.com/PostHog/posthog-js/commit/a77115bbfdd9e89a8510ad2faf9e8327863c2a33) Thanks [@marandaneto](https://github.com/marandaneto)! - Log shutdown timeouts without rejecting, and correct the Node.js `shutdown()` return type to `Promise<void>`.
  (2026-08-12)

## 1.47.0

### Minor Changes

- [#4436](https://github.com/PostHog/posthog-js/pull/4436) [`80f15a3`](https://github.com/PostHog/posthog-js/commit/80f15a386621514c43f19e99ee4e3f702e4d369d) Thanks [@jakesciotto](https://github.com/jakesciotto)! - feat(surveys): optional intro screen shown before the first question

  Surveys can now display an intro screen before question 1, configured via the new
  `displayIntroScreen`, `introScreenHeader`, `introScreenDescription`,
  `introScreenDescriptionContentType`, and `introScreenButtonText` appearance fields.
  The intro is dismissed with a button and records no response, does not affect
  completion or partial-response metrics, does not re-fire "survey shown", and is
  skipped when a survey is resumed with answers in progress. Intro copy is
  translatable like the thank-you message. `renderSurveysPreview` accepts
  `previewPageIndex: -1` (exported as `INTRO_SCREEN_PREVIEW_INDEX`) to preview the
  intro screen. (2026-08-10)

## 1.46.9

### Patch Changes

- [#4423](https://github.com/PostHog/posthog-js/pull/4423) [`64ba193`](https://github.com/PostHog/posthog-js/commit/64ba19370e4a974596712296c8a7f80ddbcc13b1) Thanks [@marandaneto](https://github.com/marandaneto)! - Use Node's zlib gzip implementation for Node SDK payloads to avoid sustained memory growth from frequent Web Streams compression.
  (2026-08-06)
- Updated dependencies [[`75fb719`](https://github.com/PostHog/posthog-js/commit/75fb719bafd4eeb22ed41e10958d32a388c9883e)]:
  - @posthog/types@1.402.2

## 1.46.8

### Patch Changes

- [#4380](https://github.com/PostHog/posthog-js/pull/4380) [`3c40b6c`](https://github.com/PostHog/posthog-js/commit/3c40b6cecd66633d16f3f94ec6614af656445f2e) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep request timeouts active through response body consumption and clarify eventual event UUID deduplication semantics.
  (2026-08-05)
- Updated dependencies [[`3c40b6c`](https://github.com/PostHog/posthog-js/commit/3c40b6cecd66633d16f3f94ec6614af656445f2e)]:
  - @posthog/types@1.401.1

## 1.46.7

### Patch Changes

- [#4287](https://github.com/PostHog/posthog-js/pull/4287) [`d3c4538`](https://github.com/PostHog/posthog-js/commit/d3c4538b7c22aa468aa0ab9e0edb63d2966618e7) Thanks [@posthog](https://github.com/apps/posthog)! - Keep `$referring_domain` and canonical `utm_*`/campaign parameters on minimal `$feature_flag_called` events. Previously the minimal allowlist stripped every campaign parameter, so a flag-called event landing first in a session could set the session's UTM attribution and channel type to NULL in web analytics.
  (2026-08-04)
- Updated dependencies [[`43d1850`](https://github.com/PostHog/posthog-js/commit/43d18506565b491c4a1013f9237aa732ae3d6f4e)]:
  - @posthog/types@1.401.0

## 1.46.6

### Patch Changes

- [#4363](https://github.com/PostHog/posthog-js/pull/4363) [`821a2c6`](https://github.com/PostHog/posthog-js/commit/821a2c6bc46c61b988f92557f52a0b84afb342a8) Thanks [@marandaneto](https://github.com/marandaneto)! - Safely capture circular and otherwise unknown telemetry values with a shared JSON-safe value converter.
  (2026-08-04)

## 1.46.5

### Patch Changes

- [#4235](https://github.com/PostHog/posthog-js/pull/4235) [`7db0e8c`](https://github.com/PostHog/posthog-js/commit/7db0e8c2a46edfc180b1d13d3b23fbcac867e552) Thanks [@hpouillot](https://github.com/hpouillot)! - Preserve messages, source locations, and existing stacks from browser errors that do not provide a same-realm `Error` object.
  (2026-08-03)

## 1.46.4

### Patch Changes

- [#4381](https://github.com/PostHog/posthog-js/pull/4381) [`f3a71a1`](https://github.com/PostHog/posthog-js/commit/f3a71a1f462384543de5f39762c3c1ed7b532be8) Thanks [@marandaneto](https://github.com/marandaneto)! - Clear completed lifecycle timeout handles so successful shutdowns do not leave timers running.
  (2026-08-03)

## 1.46.3

### Patch Changes

- [#4155](https://github.com/PostHog/posthog-js/pull/4155) [`eb0a793`](https://github.com/PostHog/posthog-js/commit/eb0a7930eebf2474dc03846b36891dc33df112f7) Thanks [@ATKasem](https://github.com/ATKasem)! - fix: `personProperties` and `groupProperties` on the feature flag methods are no longer typed as `Record<string, string>`, so numeric and boolean values type-check without a cast. Local evaluation already handled them — `matchProperty` takes `Record<string, any>` and compares numerically for `gt`/`gte`/`lt`/`lte` — only the public types disagreed. These now use the shared `Properties` type (`personProperties?: Properties`, `groupProperties?: Record<string, Properties>`), matching `setPersonPropertiesForFlags`/`setGroupPropertiesForFlags` so the `any` can be narrowed later. Types only, no runtime change.
  (2026-08-03)

## 1.46.2

### Patch Changes

- [#4347](https://github.com/PostHog/posthog-js/pull/4347) [`7c3a9af`](https://github.com/PostHog/posthog-js/commit/7c3a9af42be80051705f7fe820623dd7e1b879d5) Thanks [@marandaneto](https://github.com/marandaneto)! - Preserve events added to a full queue while an earlier batch is being flushed.
  (2026-08-03)

## 1.46.1

### Patch Changes

- [#4332](https://github.com/PostHog/posthog-js/pull/4332) [`b9a241e`](https://github.com/PostHog/posthog-js/commit/b9a241ec862ba5b753ef34d94c856257bdff2a2f) Thanks [@ioannisj](https://github.com/ioannisj)! - Fix `identify()` leaving a user anonymous when the supplied ID already matches the persisted distinct ID (for example after a non-identified bootstrap seeded the same ID). The user is now marked identified and a person-processed `$set` event is captured. Ports the same fix from posthog-js (browser) to the shared core used by React Native, Node, and posthog-js-lite.
  (2026-07-31)

## 1.46.0

### Minor Changes

- [#4308](https://github.com/PostHog/posthog-js/pull/4308) [`6e7f3ae`](https://github.com/PostHog/posthog-js/commit/6e7f3aeaf65d66d015508aec0618c0d7fe505db5) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Emit the release id that posthog-cli injects into your bundle as `$release_id` on `$exception` events, so PostHog can attach exceptions to a release without joining through symbol sets. Adds `getInjectedReleaseId()` to `@posthog/core`. The property is only attached when an injected release id can be read.
  (2026-07-30)

## 1.45.3

### Patch Changes

- [#4325](https://github.com/PostHog/posthog-js/pull/4325) [`3bd8a2d`](https://github.com/PostHog/posthog-js/commit/3bd8a2d7599c0ee089594e27be39f3af171e5371) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix dead-click false positives on WebKit when the SDK uses an iframe-sourced MutationObserver fallback.
  (2026-07-30)

## 1.45.2

### Patch Changes

- [#4304](https://github.com/PostHog/posthog-js/pull/4304) [`c7099e9`](https://github.com/PostHog/posthog-js/commit/c7099e9dbe58455efb0bfb47e1f211effb914a61) Thanks [@lucasheriques](https://github.com/lucasheriques)! - fix(surveys): only wait for feature flags on surveys that repeat

  Surveys stopped being shown while feature flags were still loading, even when a cached
  enabled value for their internal targeting flag was already available. Popover and widget
  surveys recovered on the next evaluation, but a survey your own code renders (type `api`)
  is evaluated once, so it was dropped for that page load and never reappeared.

  That wait is only needed for surveys that repeat, where stored per-survey state is keyed by
  iteration and cannot be relied on to record that someone already answered. Other surveys
  keep one stable key that already prevents a repeat display, so they are now evaluated
  against the cached flag right away. (2026-07-29)

## 1.45.1

### Patch Changes

- [#4234](https://github.com/PostHog/posthog-js/pull/4234) [`6c8fde0`](https://github.com/PostHog/posthog-js/commit/6c8fde02691d7f4aae257b6d7b0753e72d946ccb) Thanks [@hpouillot](https://github.com/hpouillot)! - Normalize V8 Promise combinator stack frames so input indexes are not treated as source filenames.
  (2026-07-23)

## 1.45.0

### Minor Changes

- [#4222](https://github.com/PostHog/posthog-js/pull/4222) [`0f2407b`](https://github.com/PostHog/posthog-js/commit/0f2407bbd98cab7d38a23f0466bbdccf3e0bdbf3) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - feat: add a default-value option to `isFeatureEnabled`

  `isFeatureEnabled(key, { defaultValue: false })` now returns the given default when the flag has no value — flags not loaded yet, or no flag with that key — and the return type narrows to `boolean`. The option name is the same in posthog-js, posthog-js-lite, and posthog-react-native. Without `defaultValue`, behavior is unchanged: `boolean | undefined`. (2026-07-22)

### Patch Changes

- Updated dependencies [[`0f2407b`](https://github.com/PostHog/posthog-js/commit/0f2407bbd98cab7d38a23f0466bbdccf3e0bdbf3)]:
  - @posthog/types@1.398.0

## 1.44.0

### Minor Changes

- [#4172](https://github.com/PostHog/posthog-js/pull/4172) [`9621830`](https://github.com/PostHog/posthog-js/commit/9621830c359a9955ffec0db61164e5fc450e5443) Thanks [@haacked](https://github.com/haacked)! - send minimal `$feature_flag_called` events when the server enables it

  When the v2 `/flags` response carries `minimalFlagCalledEvents: true` (or, for posthog-node local evaluation, the flag-definitions payload carries `minimal_flag_called_events: true`) and the evaluated flag is not linked to an experiment (`$feature_flag_has_experiment === false`), `$feature_flag_called` events are rebuilt from a strict allowlist of flag-evaluation, processing-control, and SDK-identity properties. Super properties, `$set`/`$set_once`, the `$feature/<key>` enumeration, `$active_feature_flags`, and the context envelope are stripped. Any missing signal (no gate on the response, bootstrapped or locally injected flags, `has_experiment` unknown) falls back to the full event, and experiment-linked flags always send the full envelope. The gate is stored alongside the cached flags (posthog-js persistence, posthog-node poller state) and is server-controlled, with no SDK-side configuration. `before_send` runs after the filter and may re-add stripped properties. (2026-07-20)

## 1.43.1

### Patch Changes

- [#4168](https://github.com/PostHog/posthog-js/pull/4168) [`06d19a2`](https://github.com/PostHog/posthog-js/commit/06d19a2c5ab7801971219f8b50131f19e5f0ed17) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Avoid Next.js Edge runtime warnings for native compression and fatal error handling.
  (2026-07-16)

## 1.43.0

### Minor Changes

- [#4159](https://github.com/PostHog/posthog-js/pull/4159) [`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110) Thanks [@haacked](https://github.com/haacked)! - add `$feature_flag_has_experiment` to `$feature_flag_called` events

  `$feature_flag_called` events now carry a `$feature_flag_has_experiment` boolean sourced from the server's `has_experiment` flag metadata (the `/flags?v=2` response for remote evaluation, the `/api/feature_flag/local_evaluation` definitions for posthog-node local evaluation). The property is only sent when the server explicitly reports `has_experiment`; it is omitted entirely when the value is unknown (older servers, missing metadata, bootstrapped or locally injected flags). (2026-07-16)

### Patch Changes

- Updated dependencies [[`fad6d9a`](https://github.com/PostHog/posthog-js/commit/fad6d9adae4163cd63859766916cdcbae629a110)]:
  - @posthog/types@1.396.0

## 1.42.1

### Patch Changes

- [#4153](https://github.com/PostHog/posthog-js/pull/4153) [`fc2cb2e`](https://github.com/PostHog/posthog-js/commit/fc2cb2e6e7accf23ed1f075f6da996f6ba575276) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Log a `warn` (previously `info`) when the local event queue is full and the oldest event is dropped, matching the severity Python and Rust already use for this condition.
  (2026-07-15)

## 1.42.0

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

## 1.41.1

### Patch Changes

- [#4090](https://github.com/PostHog/posthog-js/pull/4090) [`6dd8827`](https://github.com/PostHog/posthog-js/commit/6dd88274193e07a5f9f4bcb816dfca49cfe072d7) Thanks [@lucasheriques](https://github.com/lucasheriques)! - chore: survey seen-key and repeat-activation helpers now live in @posthog/core, shared by the web and React Native SDKs. Core's survey enums are now const-object literal unions (matching the web SDK's existing pattern), so the same values type-check across both SDKs. No behavior change. Type-level note: enum members no longer work as standalone type annotations (e.g. `SurveyType.Popover` as a type); use the exported union types instead. Runtime values are unchanged.
  (2026-07-14)

## 1.41.0

### Minor Changes

- [#4101](https://github.com/PostHog/posthog-js/pull/4101) [`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9) Thanks [@posthog](https://github.com/apps/posthog)! - Normalize the error tracking rate-limiter config to first-class options. The browser SDK now reads `exceptionRateLimiterRefillRate` / `exceptionRateLimiterBucketSize` on `error_tracking`, with the previous double-underscore `__exceptionRateLimiterRefillRate` / `__exceptionRateLimiterBucketSize` options deprecated but still honoured as a fallback. The option shape (`ExceptionRateLimiterConfig`) and default-resolution logic (`resolveExceptionRateLimiterConfig`) now live in `@posthog/core` and are shared between the browser and Node SDKs.
  (2026-07-14)

### Patch Changes

- Updated dependencies [[`dc2aa5b`](https://github.com/PostHog/posthog-js/commit/dc2aa5b3175dd4112347c16d16725045d63387f9)]:
  - @posthog/types@1.394.0

## 1.40.2

### Patch Changes

- [#4105](https://github.com/PostHog/posthog-js/pull/4105) [`203284a`](https://github.com/PostHog/posthog-js/commit/203284ad0234a667153ec96c34d0e61c4847f4b2) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Extract the `/batch/` submission out of `_flush()` and `sendImmediate()` into a single overridable `protected sendBatch()` seam on `PostHogCoreStateless`, and widen `requestTimeout`/`historicalMigration` to `protected`. Add an overridable queue-route seam (`getQueueRouteKey`, `persistedQueueKeyForRoute`, `getActiveQueueRoutes`) so a subclass can partition events across independent queues that batch, flush, retry, and persist separately, plus an `AiQueue` persisted-property key and a `route` argument on `sendBatch`. This is an internal, behavior-preserving refactor — with the default single route the enqueue/flush/shutdown/reset paths are byte-identical (v0 request shape, retry, 413 handling, and error surfacing unchanged), so browser and React Native are unaffected. Groundwork for opt-in Capture V1 support in `posthog-node`, where `$ai_*` events stay on the legacy transport isolated from the V1 route.
  (2026-07-11)

## 1.40.1

### Patch Changes

- [#4121](https://github.com/PostHog/posthog-js/pull/4121) [`e6b5ab2`](https://github.com/PostHog/posthog-js/commit/e6b5ab21acb5c14f903af6fcd84118fb474a7563) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Prevent shutdown from looping forever when a flush makes no queue progress.
  (2026-07-09)

- [#4120](https://github.com/PostHog/posthog-js/pull/4120) [`d0e531a`](https://github.com/PostHog/posthog-js/commit/d0e531af583fd47c6a9f1d11de421398db55f0c8) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Coalesce concurrent flush requests to avoid chaining redundant flushes while offline.
  (2026-07-09)

## 1.40.0

### Minor Changes

- [#4115](https://github.com/PostHog/posthog-js/pull/4115) [`86bb3a5`](https://github.com/PostHog/posthog-js/commit/86bb3a50c122852b47b7ced16bec239b801d05f2) Thanks [@DanielVisca](https://github.com/DanielVisca)! - add the posthog.metrics API (count, gauge, histogram) — alpha

  A statsd-style pre-aggregating metrics client for the PostHog Metrics product (alpha). Samples are folded into per-series aggregates in memory (counts sum, gauges keep the last value, histograms accumulate buckets) and flushed periodically as OTLP/JSON to `/i/v1/metrics` — one data point per series per flush window, no matter how many calls. No OpenTelemetry SDK setup required:

  ```ts
  posthog.metrics.count("orders_created", 1);
  posthog.metrics.gauge("active_connections", 42);
  posthog.metrics.histogram("api_latency", 187, { unit: "ms" });
  ```

  Configure via `metrics: { serviceName, environment, flushIntervalMs, maxSeriesPerFlush, beforeSend, ... }`. (2026-07-08)

### Patch Changes

- Updated dependencies [[`86bb3a5`](https://github.com/PostHog/posthog-js/commit/86bb3a50c122852b47b7ced16bec239b801d05f2)]:
  - @posthog/types@1.393.0

## 1.39.6

### Patch Changes

- [#4059](https://github.com/PostHog/posthog-js/pull/4059) [`532f2c3`](https://github.com/PostHog/posthog-js/commit/532f2c3b07f6cd44a10c40790616256d24f2e5a1) Thanks [@jiuyige](https://github.com/jiuyige)! - Add per-call sendEvent option support to React Native feature flag helpers.
  (2026-07-02)

## 1.39.5

### Patch Changes

- [#4048](https://github.com/PostHog/posthog-js/pull/4048) [`5e7e132`](https://github.com/PostHog/posthog-js/commit/5e7e132757682e4f91d40601506b635f346c7b67) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - fix: feature-flag properties (`$feature/*` and `$active_feature_flags`) passed explicitly to `capture()` now take precedence over the SDK's cached flag values, matching posthog-js (web) and posthog-android
  (2026-07-02)

## 1.39.4

### Patch Changes

- [#4055](https://github.com/PostHog/posthog-js/pull/4055) [`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry `/flags` requests that receive HTTP 502 or 504 responses across SDKs that use the shared core flags client.
  (2026-07-02)

## 1.39.3

### Patch Changes

- [#4028](https://github.com/PostHog/posthog-js/pull/4028) [`a664b81`](https://github.com/PostHog/posthog-js/commit/a664b815dd074c8eed87830904fa182306d07e6b) Thanks [@marandaneto](https://github.com/marandaneto)! - Make Node `flush()` wait for pending asynchronous SDK work before draining the event queue, so events produced by helpers like `captureException()` are not missed. Pending work rejections no longer prevent queued events from flushing.
  (2026-07-01)

## 1.39.2

### Patch Changes

- [#4027](https://github.com/PostHog/posthog-js/pull/4027) [`ab118d2`](https://github.com/PostHog/posthog-js/commit/ab118d278856e5f995229ab476987fcac936a25a) Thanks [@marandaneto](https://github.com/marandaneto)! - Safely serialize event batches with circular property references instead of crashing during flush.
  (2026-06-30)

## 1.39.1

### Patch Changes

- [#3998](https://github.com/PostHog/posthog-js/pull/3998) [`0c95bce`](https://github.com/PostHog/posthog-js/commit/0c95bce7a2b01707691783a41730ec89699cb429) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry capture and logs requests on transient HTTP errors such as 408, 429, and 5xx while continuing to avoid retries for non-retryable 4xx responses.
  (2026-06-30)

## 1.39.0

### Minor Changes

- [#4006](https://github.com/PostHog/posthog-js/pull/4006) [`0063128`](https://github.com/PostHog/posthog-js/commit/0063128fc443158e44c9b6bab623420fc04d8c4c) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add `groupIdentifyImmediate()` to await the network request when identifying a group, mirroring `captureImmediate`/`identifyImmediate`/`aliasImmediate`. Useful in edge/serverless environments where the background queue may not flush. The Convex integration now uses it directly instead of routing `$groupidentify` through `captureImmediate`.
  (2026-06-30)

## 1.38.1

### Patch Changes

- [#3961](https://github.com/PostHog/posthog-js/pull/3961) [`619a25c`](https://github.com/PostHog/posthog-js/commit/619a25ce5d4aa5a5f82724863facff4e0029e44b) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry feature flag requests after transient network errors only. The feature flag request retry count defaults to 1 and can be set to 0 to disable retries.
  (2026-06-29)

## 1.38.0

### Minor Changes

- [#3977](https://github.com/PostHog/posthog-js/pull/3977) [`6200888`](https://github.com/PostHog/posthog-js/commit/6200888e5741dea2e6e11a5da1c98b6c79e62a3f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `getAllFeatureFlags()`, which returns all currently loaded feature flags as structured `FeatureFlagResult`s (`key`, `enabled`, `variant`, `payload`). It is a synchronous read of the cached flags and does not send a `$feature_flag_called` event.
  (2026-06-26)

## 1.37.3

### Patch Changes

- [#3955](https://github.com/PostHog/posthog-js/pull/3955) [`8e9689a`](https://github.com/PostHog/posthog-js/commit/8e9689a9018d184b80f32fc4874686d7243970e2) Thanks [@marandaneto](https://github.com/marandaneto)! - Dedupe feature flag called events per returned flag value.
  (2026-06-24)

## 1.37.2

### Patch Changes

- [#3942](https://github.com/PostHog/posthog-js/pull/3942) [`c9c8925`](https://github.com/PostHog/posthog-js/commit/c9c8925b1c63d2f02c3caeef5dc962ad31866459) Thanks [@hpouillot](https://github.com/hpouillot)! - Fix browser console log capture when session activity timestamps are missing and refresh session attributes for each log.
  (2026-06-24)

## 1.37.1

### Patch Changes

- [#3932](https://github.com/PostHog/posthog-js/pull/3932) [`bf6947d`](https://github.com/PostHog/posthog-js/commit/bf6947d3e12ac512c99185be9b8b134c04eb563a) Thanks [@ioannisj](https://github.com/ioannisj)! - Support session replay event triggers in React Native. Recording stays paused until the client captures an event whose name matches a server-configured `sessionRecording.eventTriggers` entry, then records for the rest of that session; it re-arms on session rotation and AND-combines with the linked-flag gate. Requires `@posthog/react-native-plugin` >= 2.1.1 (which pins the native SDKs that defer event-trigger gating to the JS layer).
  (2026-06-23)

## 1.37.0

### Minor Changes

- [#3879](https://github.com/PostHog/posthog-js/pull/3879) [`440e370`](https://github.com/PostHog/posthog-js/commit/440e370fda48d629352f3280471a228ee973dcb0) Thanks [@ioannisj](https://github.com/ioannisj)! - Deprecate `disableRemoteConfig`. Remote config is now always loaded and the option is a no-op. It will be removed in a future version. Also promote the previously experimental `disableSurveys` and `maskAllSandboxedViews` options to GA.
  (2026-06-23)

## 1.36.0

### Minor Changes

- [#3921](https://github.com/PostHog/posthog-js/pull/3921) [`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `disable_capture_url_hashes` to strip URL fragments from automatically captured URLs. It is disabled by default for backwards compatibility, and enabled automatically when `config.defaults` is `'2026-06-25'` or later. Enabling it (either explicitly or via the `'2026-06-25'` defaults) is a breaking behavior change for SPAs that rely on URL hashes for routing or analytics, because hash-based routes will be collapsed to the same URL without the fragment in fields such as `$current_url`, `$initial_current_url`, `$session_entry_url`, autocapture `$elements[*].attr__href`, `$external_click_url`, replay `href` URLs, heatmaps, web vitals `$current_url`, logs `url.full`, conversations `current_url`/`request_url`, or Next.js Pages Router `$pageview` `$current_url`.

  If you only want to capture some hashes, leave hash capture enabled and use `before_send` to remove or redact sensitive hash values before events are sent. (2026-06-23)

### Patch Changes

- Updated dependencies [[`c28b161`](https://github.com/PostHog/posthog-js/commit/c28b16143d04caade1d024819017b89cef3162ad)]:
  - @posthog/types@1.391.0

## 1.35.4

### Patch Changes

- [#3895](https://github.com/PostHog/posthog-js/pull/3895) [`ce528ed`](https://github.com/PostHog/posthog-js/commit/ce528ed73936bbefa47f52e90cce8e11bb4205cc) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Console log auto-capture (`logs: { captureConsoleLogs: true }`) now flows through the same pipeline as `posthog.captureLog()`, `posthog.logger.*`, and PostHog's other SDKs, instead of OpenTelemetry. As a result:
  - the bundled OpenTelemetry dependencies are removed, shrinking the lazily-loaded logs chunk
  - auto-captured console logs now run through `logs.beforeSend` (the same hook as `captureLog`/`logger.*`), so you can redact or drop sensitive console output before it's sent. To treat console logs differently from manual logs, branch on the record's `log.source` attribute: auto-captured console logs set it to `console.<method>` (e.g. `console.error`), while manual `captureLog`/`logger.*` logs leave it unset
  - console logs now link to the person's profile: they carry the person id as `posthogDistinctId`, the attribute PostHog uses to associate logs with a person ([docs](https://posthog.com/docs/logs/link-person)). The old path used `distinct_id`, which isn't used for person linking by default, so console logs previously didn't appear on person profiles unless you'd configured a custom key.

  Console logs keep their `posthog-browser-logs` `service.name`, their `console` instrumentation scope, and their `log.source: console.<level>` attribute.

  As part of moving onto the shared pipeline, console records now use PostHog's standard log field names — the same ones programmatic web logs and other SDKs use, and the ones the Logs UI surfaces. For the fields below the **values are unchanged** — only the attribute names/locations differ:
  - `distinct_id` → `posthogDistinctId` (record attribute)
  - `location.href` → `url.full` (record attribute; same value — the page URL)
  - `session.id` (resource attribute) → `sessionId` (record attribute) — renamed and moved
  - `host` and `window.id` move from resource attributes to record attributes (names unchanged)
  - records also now carry the standard SDK context shared by other logs, including `feature_flags`

  For most projects this needs no action — these are already the canonical log fields. The only thing to update is a saved Logs query or dashboard built specifically on an **old** console attribute name, for example:
  - `attributes.distinct_id` → `attributes.posthogDistinctId`
  - `attributes.location.href` → `attributes.url.full`
  - `resource.attributes.session.id` → `attributes.sessionId`
  - `resource.attributes.host` / `resource.attributes.window.id` → `attributes.host` / `attributes.window.id` (2026-06-22)

## 1.35.3

### Patch Changes

- [#3903](https://github.com/PostHog/posthog-js/pull/3903) [`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate custom event UUID overrides and generate new UUIDs when invalid.
  (2026-06-19)
- Updated dependencies [[`6b21f77`](https://github.com/PostHog/posthog-js/commit/6b21f77291aeea64ce8229eb28196d1acacc20ce)]:
  - @posthog/types@1.390.2

## 1.35.2

### Patch Changes

- [#3886](https://github.com/PostHog/posthog-js/pull/3886) [`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending deprecated no-op top-level `type`, `library`, and `library_version` fields in event batch payloads. Use `properties.$lib` and `properties.$lib_version` for SDK metadata; legacy queued `library` and `library_version` values are used as fallbacks when the official `$` properties are missing.
  (2026-06-18)

## 1.35.1

### Patch Changes

- [#3876](https://github.com/PostHog/posthog-js/pull/3876) [`d7b1a03`](https://github.com/PostHog/posthog-js/commit/d7b1a031761cdd6aa8cf6b28f828a2fa29ac0765) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Deprecate `getFeatureFlagPayload` in favor of `getFeatureFlagResult`, which returns the flag value and payload from a single evaluation. `getFeatureFlagPayload` continues to work.
  (2026-06-17)

## 1.35.0

### Minor Changes

- [#3865](https://github.com/PostHog/posthog-js/pull/3865) [`b469830`](https://github.com/PostHog/posthog-js/commit/b469830a308761005c963872c349de5fa4b35f39) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - The browser's programmatic logs API (`posthog.captureLog()` / `posthog.logger.*`) now runs through the shared `@posthog/core` logs pipeline that React Native already uses — no change to the public API or existing behavior. Log delivery is more resilient as a result: oversized batches are split automatically, failed sends retry with exponential backoff, and delivery resumes when the browser comes back online.
  (2026-06-17)

### Patch Changes

- Updated dependencies [[`b469830`](https://github.com/PostHog/posthog-js/commit/b469830a308761005c963872c349de5fa4b35f39)]:
  - @posthog/types@1.389.0

## 1.34.0

### Minor Changes

- [#3848](https://github.com/PostHog/posthog-js/pull/3848) [`bd07ec4`](https://github.com/PostHog/posthog-js/commit/bd07ec42968ada9099a31cf7d61b106af22267ca) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add a `disableRemoteFeatureFlags` option and a public `updateFlags(flags, payloads?, { merge })` method, for apps that evaluate feature flags outside the SDK (for example on their own backend) and want to supply the results at runtime instead of having the SDK fetch them.

  With `disableRemoteFeatureFlags: true`, the SDK no longer fetches or evaluates feature flags from PostHog — `identify()`, `group()`, and `reset()` stop triggering `/flags` requests — while `getFeatureFlag()` and `getFeatureFlagPayload()` keep working against the values you supply. Provide those values (with optional payloads) at runtime via `updateFlags(flags, payloads?, { merge })`; they persist across restarts. This mirrors the web SDK's `advanced_disable_feature_flags` and `updateFlags`. (2026-06-17)

## 1.33.0

### Minor Changes

- [#3709](https://github.com/PostHog/posthog-js/pull/3709) [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e) Thanks [@posthog](https://github.com/apps/posthog)! - Add `unsetPersonProperties()` to remove person properties, the counterpart to `setPersonProperties()`. Previously the only way to unset a person property was to hand-pass a `$unset` array inside a `capture()` call.
  (2026-06-16)

### Patch Changes

- [#3756](https://github.com/PostHog/posthog-js/pull/3756) [`b3ec845`](https://github.com/PostHog/posthog-js/commit/b3ec8453d3678bd7ab6737b25bae003e61117ef9) Thanks [@archievi](https://github.com/archievi)! - Drop the event and log a warning when a `before_send` hook removes the `token` property, instead of silently sending an event that ingest rejects with a 401.
  (2026-06-16)
- Updated dependencies [[`c9c7df1`](https://github.com/PostHog/posthog-js/commit/c9c7df1e7f3ae6152aa80f98b49be206fdff1b23), [`c6c163a`](https://github.com/PostHog/posthog-js/commit/c6c163aefb093d5609977ae243b056f96a2d3b4e)]:
  - @posthog/types@1.387.0

## 1.32.5

### Patch Changes

- [#3828](https://github.com/PostHog/posthog-js/pull/3828) [`8464c92`](https://github.com/PostHog/posthog-js/commit/8464c9296d73376701b72075b48ea69e09bc1d9a) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - fix: persist the session replay config from a `/flags` response before emitting the `featureflags` event, so listeners (e.g. React Native session replay linked-flag re-evaluation) read a recording config consistent with the new flag values. This only reorders two adjacent synchronous writes in the stateful core client (used by `posthog-react-native` and `@posthog/web`); the event payload is unchanged, and `posthog-node` and the browser `posthog-js` package do not use this code path.
  (2026-06-15)

## 1.32.4

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad)]:
  - @posthog/types@1.386.4

## 1.32.3

### Patch Changes

- Updated dependencies [[`dbf2377`](https://github.com/PostHog/posthog-js/commit/dbf23777e1c14a811c67697684d56145518ebe16)]:
  - @posthog/types@1.386.3

## 1.32.2

### Patch Changes

- [#3799](https://github.com/PostHog/posthog-js/pull/3799) [`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - fix(logs): when a logs `beforeSend` hook throws, log the error and drop the record (fail closed) instead of continuing the chain and enqueuing it — a buggy redaction hook must not leak an unredacted log record.
  (2026-06-11)
- Updated dependencies []:
  - @posthog/types@1.386.2

## 1.32.1

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.386.1

## 1.32.0

### Minor Changes

- [#3634](https://github.com/PostHog/posthog-js/pull/3634) [`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat(surveys): add opt-in `appearance.allowGoBack` for multi-question surveys, and make button labels translatable

  Renders a "Back" button on web surveys after the first question. Default is off — existing surveys are unchanged. Uses a visited-index history stack so back-navigation respects branching paths (`response_based`, `specific_question`), and abandoned-branch responses are pruned before submission so analytics aren't polluted. Returning to a question pre-fills the prior answer. `appearance.backButtonText` overrides the default label. The button uses the survey's text color so it stays readable on any background, and it also shows in survey previews.

  Also adds `submitButtonText` and `backButtonText` to survey-level translations, so both the submit and back button labels can be localized via `appearance` translations (previously only the per-question button text was translatable). (2026-06-10)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.386.0

## 1.31.4

### Patch Changes

- Updated dependencies [[`c11794d`](https://github.com/PostHog/posthog-js/commit/c11794dd5fbb73d99bb88600ae487f8f08f625be), [`f601c49`](https://github.com/PostHog/posthog-js/commit/f601c496338ed0be8853f94160ee3edca542ac7d)]:
  - @posthog/types@1.385.0

## 1.31.3

### Patch Changes

- Updated dependencies [[`2d21ada`](https://github.com/PostHog/posthog-js/commit/2d21ada24479c0d4f561dd3b6f5922ce3f8e4afd)]:
  - @posthog/types@1.384.3

## 1.31.2

### Patch Changes

- Updated dependencies [[`d9462b3`](https://github.com/PostHog/posthog-js/commit/d9462b3567a0b7c9b755552c303814b6fcbe3a97)]:
  - @posthog/types@1.384.2

## 1.31.1

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.384.1

## 1.31.0

### Minor Changes

- [#3782](https://github.com/PostHog/posthog-js/pull/3782) [`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect the Google Search App (GSA) as its own `$browser` value (`Google Search App`) via the cross-platform `GSA/` UA marker, instead of reporting the embedded webview as Mobile Safari (iOS) or Chrome (Android). Gated behind the new `detect_google_search_app` config option, which the `2026-05-30` config defaults opt into automatically — left off otherwise to keep existing browser attribution backwards-compatible.

  Note: `$browser_version` for `Google Search App` is not comparable across platforms — iOS yields a version like `284.0` (from `GSA/284.0.564099828`) while Android yields a version like `14.21` (from `GSA/14.21.20.28.arm64`), since Google maintains separate versioning schemes for the two apps. Avoid building cross-platform version dashboards on `$browser_version` for this browser. (2026-06-10)

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/types@1.384.0

## 1.30.14

### Patch Changes

- Updated dependencies [[`783ba46`](https://github.com/PostHog/posthog-js/commit/783ba461b0916c3f379c227d08470687d38d0768)]:
  - @posthog/types@1.383.3

## 1.30.13

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.383.2

## 1.30.12

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.383.1

## 1.30.11

### Patch Changes

- Updated dependencies [[`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767), [`393f9e2`](https://github.com/PostHog/posthog-js/commit/393f9e2a4697c6ffe52402cad6fb8550b48b5e00)]:
  - @posthog/types@1.383.0

## 1.30.10

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.382.0

## 1.30.9

### Patch Changes

- Updated dependencies [[`a7bd828`](https://github.com/PostHog/posthog-js/commit/a7bd828050d070e1b88eb69c3f9db71c5d08f446)]:
  - @posthog/types@1.381.0

## 1.30.8

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.380.1

## 1.30.7

### Patch Changes

- Updated dependencies [[`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7)]:
  - @posthog/types@1.380.0

## 1.30.6

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.379.3

## 1.30.5

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.379.2

## 1.30.4

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.379.1

## 1.30.3

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.379.0

## 1.30.2

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.378.1

## 1.30.1

### Patch Changes

- Updated dependencies [[`8181354`](https://github.com/PostHog/posthog-js/commit/8181354cae602f3f2b5e8c5b5bcd2e090e25edcc)]:
  - @posthog/types@1.378.0

## 1.30.0

### Minor Changes

- [#3708](https://github.com/PostHog/posthog-js/pull/3708) [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f) Thanks [@pauldambra](https://github.com/pauldambra)! - Detect Brave (desktop, Android, iOS), Vivaldi, Yandex, Naver Whale, DuckDuckGo, Pale Moon, and Waterfox so users on these browsers no longer get bucketed as Chrome or Firefox.

  `detectBrowser` / `detectBrowserVersion` now accept an optional third argument, `BrowserDetectionHints`, with a `brave` flag (set when `navigator.brave` exists). The browser SDK populates this automatically to catch desktop / Android Brave, which is Chromium-based and carries no UA marker. Brave on iOS is picked up purely from the `Brave/` UA marker — WebKit doesn't ship `navigator.brave`. The original two-argument signature still works for non-DOM callers. (2026-06-01)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.377.0

## 1.29.15

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.376.6

## 1.29.14

### Patch Changes

- [#3694](https://github.com/PostHog/posthog-js/pull/3694) [`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - fix(react-native): preserve non-string property types (booleans, arrays, numbers, objects) when caching person and group properties for feature flag evaluation. Previously these were force-coerced to strings via `String(value)`, causing flag conditions using boolean equality or array `contains` to fail on device while the PostHog UI still evaluated correctly.
  (2026-05-31)
- Updated dependencies []:
  - @posthog/types@1.376.5

## 1.29.13

### Patch Changes

- [#3681](https://github.com/PostHog/posthog-js/pull/3681) [`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - unify captureException in posthog core
  (2026-05-28)
- Updated dependencies []:
  - @posthog/types@1.376.4

## 1.29.12

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.376.3

## 1.29.11

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.376.2

## 1.29.10

### Patch Changes

- [#3665](https://github.com/PostHog/posthog-js/pull/3665) [`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2) Thanks [@ioannisj](https://github.com/ioannisj)! - Don't autocapture PostHog's own `PostHogFetchNetworkError` (raised when the device is offline) as a `$exception`. These connectivity failures are expected and were flooding error tracking with internal SDK noise. Adds an `isPostHogFetchNetworkError` type guard to `@posthog/core` so SDKs can detect these errors.
  (2026-05-26)
- Updated dependencies []:
  - @posthog/types@1.376.1

## 1.29.9

### Patch Changes

- [#3639](https://github.com/PostHog/posthog-js/pull/3639) [`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda) Thanks [@marandaneto](https://github.com/marandaneto)! - Use native async gzip compression for session recording events when CompressionStream is available.
  (2026-05-22)
- Updated dependencies []:
  - @posthog/types@1.376.0

## 1.29.8

### Patch Changes

- Updated dependencies [[`2e1d5f4`](https://github.com/PostHog/posthog-js/commit/2e1d5f4081c98a04e6a16f57e42491911453994d)]:
  - @posthog/types@1.375.0

## 1.29.7

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.374.4

## 1.29.6

### Patch Changes

- [#3581](https://github.com/PostHog/posthog-js/pull/3581) [`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587) Thanks [@Ashut0sh-mishra](https://github.com/Ashut0sh-mishra)! - Detect Oculus Browser (Meta Quest headsets) correctly instead of falling back to Chrome
  (2026-05-20)
- Updated dependencies [[`557b893`](https://github.com/PostHog/posthog-js/commit/557b8934aa0b990184e0376fb1fc28433ad336c6)]:
  - @posthog/types@1.374.3

## 1.29.5

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.374.2

## 1.29.4

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.374.1

## 1.29.3

### Patch Changes

- Updated dependencies [[`594ea11`](https://github.com/PostHog/posthog-js/commit/594ea1146045d49080f6dfd951b037c13278e975)]:
  - @posthog/types@1.374.0

## 1.29.2

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.373.5

## 1.29.1

### Patch Changes

- [#3602](https://github.com/PostHog/posthog-js/pull/3602) [`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate gzip request bodies at the browser send boundary and fall back to JSON if the outgoing body is not gzip data.
  (2026-05-12)
- Updated dependencies []:
  - @posthog/types@1.373.4

## 1.29.0

### Minor Changes

- [#3599](https://github.com/PostHog/posthog-js/pull/3599) [`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Expose UUID and cookie helpers from `@posthog/core` and `posthog-node` for users managing distinct_id outside the browser SDK (e.g. Lambda functions handing out cross-domain redirects). The helpers were already implemented in `@posthog/next` — this change lifts them to core so all SDKs can re-use them. `@posthog/next` now re-exports the same surface from `@posthog/core` to keep existing consumers working without churn. Closes #2143.
  (2026-05-12)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.373.3

## 1.28.7

### Patch Changes

- [#3568](https://github.com/PostHog/posthog-js/pull/3568) [`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77) Thanks [@marandaneto](https://github.com/marandaneto)! - Validate native gzip output before sending requests and fall back when CompressionStream returns malformed data.
  (2026-05-11)
- Updated dependencies []:
  - @posthog/types@1.373.2

## 1.28.6

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.373.1

## 1.28.5

### Patch Changes

- Updated dependencies [[`4c0c7d9`](https://github.com/PostHog/posthog-js/commit/4c0c7d9f48e6f4f5301f8208285191f62dc8407a), [`0a835fa`](https://github.com/PostHog/posthog-js/commit/0a835fa1d5db988d508aa023240ab5b4b50f0969)]:
  - @posthog/types@1.373.0

## 1.28.4

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.10

## 1.28.3

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.9

## 1.28.2

### Patch Changes

- [#3516](https://github.com/PostHog/posthog-js/pull/3516) [`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: consume fetch response body to prevent CF Workers runtime warnings
  (2026-05-04)

- [#3515](https://github.com/PostHog/posthog-js/pull/3515) [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1) Thanks [@marandaneto](https://github.com/marandaneto)! - Gate survey translation logs behind SDK debug logging to avoid production console spam.
  (2026-05-04)
- Updated dependencies []:
  - @posthog/types@1.372.8

## 1.28.1

### Patch Changes

- [#3512](https://github.com/PostHog/posthog-js/pull/3512) [`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6) Thanks [@marandaneto](https://github.com/marandaneto)! - Do not crash when the React Native SDK is initialized without an API key; initialize as disabled and log an error instead. Disabled clients now also skip manual reload/flush/survey/log network calls.
  (2026-05-04)
- Updated dependencies []:
  - @posthog/types@1.372.7

## 1.28.0

### Minor Changes

- [#3492](https://github.com/PostHog/posthog-js/pull/3492) [`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c) Thanks [@lucasheriques](https://github.com/lucasheriques)! - Add translated survey rendering support in React Native and share survey translation logic through `@posthog/core`.
  (2026-05-01)

- [#3480](https://github.com/PostHog/posthog-js/pull/3480) [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add manual log capture API for React Native: `posthog.captureLog()`, `posthog.logger.{trace,debug,info,warn,error,fatal}()`, `posthog.flushLogs()`, and a `logs` config option on the constructor. Records ship to PostHog's logs product (`/i/v1/logs`) in OTLP format, batched on a timer / AppState change / buffer fill, and persisted to a dedicated logs-storage file.

  Manual capture is unconditional — calling the API ships records, matching the events pipeline's manual `capture()` shape. Only blockers: `optedOut`, missing/empty `body`, and missing API key. The wire field `response.logs.captureConsoleLogs` is browser-only (it gates the JS SDK's `console.*` autocapture extension) and is not read by RN. When console autocapture lands on RN as a follow-up, that PR will introduce a local opt-in for the autocapture path specifically; manual capture will remain unconditional. (2026-05-01)

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.6

## 1.27.9

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.5

## 1.27.8

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.4

## 1.27.7

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.3

## 1.27.6

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.2

## 1.27.5

### Patch Changes

- [#3464](https://github.com/PostHog/posthog-js/pull/3464) [`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Avoid using `Blob.stream()` for native async gzip compression to prevent Safari `NotReadableError` stream failures.
  (2026-04-24)
- Updated dependencies []:
  - @posthog/types@1.372.1

## 1.27.4

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.372.0

## 1.27.3

### Patch Changes

- Updated dependencies []:
  - @posthog/types@1.371.4

## 1.27.2

### Patch Changes

- [#3437](https://github.com/PostHog/posthog-js/pull/3437) [`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Disable the core client instead of throwing when the API key is missing, blank, or invalid.
  (2026-04-24)
- Updated dependencies []:
  - @posthog/types@1.371.3

## 1.27.1

### Patch Changes

- [#3453](https://github.com/PostHog/posthog-js/pull/3453) [`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Lift OTLP log serialization helpers from posthog-js into @posthog/core so the
  upcoming React Native logs feature consumes the same builders. Browser gains
  two fixes as a side effect: NaN and ±Infinity attribute values no longer get
  silently dropped during JSON encoding, and the scope.version OTLP field is
  now populated with the SDK version (changes the server's instrumentation_scope
  column from "posthog-js@" to "posthog-js@<semver>"). (2026-04-23)
- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - @posthog/types@1.371.2

## 1.27.0

### Minor Changes

- [#3432](https://github.com/PostHog/posthog-js/pull/3432) [`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de) Thanks [@richardsolomou](https://github.com/richardsolomou)! - refactor: rename `__add_tracing_headers` to `addTracingHeaders`. The `__` prefix signalled an internal/experimental option, but the config is a public API (documented for linking LLM traces to session replays). `__add_tracing_headers` continues to work as a deprecated alias on the browser SDK.

  Also exposes `patchFetchForTracingHeaders` from `@posthog/core` so non-browser SDKs can reuse the implementation. (2026-04-23)

## 1.26.0

### Minor Changes

- [#3389](https://github.com/PostHog/posthog-js/pull/3389) [`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246) Thanks [@hpouillot](https://github.com/hpouillot)! - Add exception steps to error tracking (aka breadcrumbs)
  (2026-04-22)

## 1.25.3

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)

## 1.25.2

### Patch Changes

- [#3351](https://github.com/PostHog/posthog-js/pull/3351) [`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56) Thanks [@dmarticus](https://github.com/dmarticus)! - Send $device_id as a top-level field in /flags requests so the feature flags service can use it for device-based bucketing during remote evaluation
  (2026-04-09)

## 1.25.1

### Patch Changes

- [#3340](https://github.com/PostHog/posthog-js/pull/3340) [`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed) Thanks [@dmarticus](https://github.com/dmarticus)! - Add device bucketing support to the React Native SDK for stable feature flag assignment across identity changes
  (2026-04-07)

## 1.25.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

## 1.24.6

### Patch Changes

- [#3320](https://github.com/PostHog/posthog-js/pull/3320) [`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: send $groupidentify for new groups even when no properties are provided
  (2026-04-02)

## 1.24.5

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)

## 1.24.4

### Patch Changes

- [#3296](https://github.com/PostHog/posthog-js/pull/3296) [`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix `captureException` crashing in React Native with `ReferenceError: Property 'Event' doesn't exist`
  (2026-03-30)

## 1.24.3

### Patch Changes

- [#3292](https://github.com/PostHog/posthog-js/pull/3292) [`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `@default` JSDoc tags to `PostHogCoreOptions` configuration properties for better IDE documentation and discoverability.
  (2026-03-27)

## 1.24.2

### Patch Changes

- [#3286](https://github.com/PostHog/posthog-js/pull/3286) [`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40) Thanks [@marandaneto](https://github.com/marandaneto)! - Use async native CompressionStream for gzip compression to avoid blocking the main thread
  (2026-03-27)

## 1.24.1

### Patch Changes

- [#3265](https://github.com/PostHog/posthog-js/pull/3265) [`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39) Thanks [@hpouillot](https://github.com/hpouillot)! - fix sourcemap upload with stdin, clean config
  (2026-03-20)

## 1.24.0

### Minor Changes

- [#3246](https://github.com/PostHog/posthog-js/pull/3246) [`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f) Thanks [@hpouillot](https://github.com/hpouillot)! - pipe chunk file path to stdin
  (2026-03-18)

## 1.23.4

### Patch Changes

- [#3236](https://github.com/PostHog/posthog-js/pull/3236) [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - fix: Clean up leaked timers in edge runtimes
  (2026-03-13)

- [#3236](https://github.com/PostHog/posthog-js/pull/3236) [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Omit the config query parameter by default to request only the necessary data
  (2026-03-13)

## 1.23.3

### Patch Changes

- [#3220](https://github.com/PostHog/posthog-js/pull/3220) [`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - add better handling for CustomEvent inside unhandled rejections
  (2026-03-11)

## 1.23.2

### Patch Changes

- [#3185](https://github.com/PostHog/posthog-js/pull/3185) [`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: export getRemoteConfigBool, getRemoteConfigNumber, and isValidSampleRate from @posthog/core
  (2026-03-02)

## 1.23.1

### Patch Changes

- [#3107](https://github.com/PostHog/posthog-js/pull/3107) [`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - warning on manual capture('$exception')
  (2026-02-18)

## 1.23.0

### Minor Changes

- [#3086](https://github.com/PostHog/posthog-js/pull/3086) [`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: support remote config for error tracking, session replay capture performance and capture logs
  (2026-02-17)

## 1.22.0

### Minor Changes

- [#3045](https://github.com/PostHog/posthog-js/pull/3045) [`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - feat: Add `getFeatureFlagResult` to PostHogCore
  (2026-02-10)

## 1.21.0

### Minor Changes

- [#2820](https://github.com/PostHog/posthog-js/pull/2820) [`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d) Thanks [@ordehi](https://github.com/ordehi)! - Add survey response validation for message length (min and max length). Fixes whitespace-only bypass for required questions. Existing surveys work unchanged but now properly reject blank responses.
  (2026-02-09)

## 1.20.2

### Patch Changes

- [#3028](https://github.com/PostHog/posthog-js/pull/3028) [`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: Queue pending feature flags reload instead of dropping requests when a reload is already in flight
  (2026-02-09)

## 1.20.1

### Patch Changes

- [#3039](https://github.com/PostHog/posthog-js/pull/3039) [`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556) Thanks [@hpouillot](https://github.com/hpouillot)! - fix(err): fix console error capturing
  (2026-02-06)

## 1.20.0

### Minor Changes

- [#3023](https://github.com/PostHog/posthog-js/pull/3023) [`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: only capture $set events if the user properties have changed
  (2026-02-04)

## 1.19.0

### Minor Changes

- [#3009](https://github.com/PostHog/posthog-js/pull/3009) [`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: add setPersonProperties method
  (2026-02-03)

## 1.18.0

### Minor Changes

- [#2996](https://github.com/PostHog/posthog-js/pull/2996) [`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a) Thanks [@matheus-vb](https://github.com/matheus-vb)! - Filter out flags marked as failed before merging with cached values, preventing transient backend errors from overwriting previously evaluated flag states
  (2026-02-03)

## 1.17.0

### Minor Changes

- [#2966](https://github.com/PostHog/posthog-js/pull/2966) [`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca) Thanks [@adboio](https://github.com/adboio)! - support "always" survey schedule
  (2026-01-29)

## 1.16.0

### Minor Changes

- [#2967](https://github.com/PostHog/posthog-js/pull/2967) [`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64) Thanks [@adboio](https://github.com/adboio)! - support auto-submit on selection for survey rating questions
  (2026-01-29)

## 1.15.0

### Minor Changes

- [#2984](https://github.com/PostHog/posthog-js/pull/2984) [`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - include possible pnpm bin path
  (2026-01-28)

## 1.14.1

### Patch Changes

- [#2971](https://github.com/PostHog/posthog-js/pull/2971) [`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: groups and groupidentify is a no-op if person profiles is set to never
  (2026-01-27)

## 1.14.0

### Minor Changes

- [#2917](https://github.com/PostHog/posthog-js/pull/2917) [`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522) Thanks [@marandaneto](https://github.com/marandaneto)! - feat: add support for person_profiles react native, core and web-lite
  (2026-01-23)

## 1.13.0

### Minor Changes

- [#2882](https://github.com/PostHog/posthog-js/pull/2882) [`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705) Thanks [@adboio](https://github.com/adboio)! - add support for question prefill in popover surveys, add useThumbSurvey hook
  (2026-01-20)

## 1.12.0

### Minor Changes

- [#2897](https://github.com/PostHog/posthog-js/pull/2897) [`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054) Thanks [@matheus-vb](https://github.com/matheus-vb)! - Add $feature_flag_error to $feature_flag_called events to track flag evaluation failures
  (2026-01-20)

- [#2931](https://github.com/PostHog/posthog-js/pull/2931) [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: before_send support for web lite and react native
  (2026-01-20)

## 1.11.0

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

## 1.10.0

### Minor Changes

- [#2881](https://github.com/PostHog/posthog-js/pull/2881) [`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2) Thanks [@adboio](https://github.com/adboio)! - add support for thumbs up/down survey rating scale
  (2026-01-16)

## 1.9.1

### Patch Changes

- [#2593](https://github.com/PostHog/posthog-js/pull/2593) [`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026) Thanks [@daibhin](https://github.com/daibhin)! - track LLMA trace_id on exceptions and exception_id on traces
  (2026-01-08)

- [#2856](https://github.com/PostHog/posthog-js/pull/2856) [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: expose default stack parser creator
  (2026-01-08)

## 1.9.0

### Minor Changes

- [#2787](https://github.com/PostHog/posthog-js/pull/2787) [`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e) Thanks [@lucasheriques](https://github.com/lucasheriques)! - feat: allow customizing text colors on web and react native
  (2025-12-22)

## 1.8.1

### Patch Changes

- [#2769](https://github.com/PostHog/posthog-js/pull/2769) [`6b0aabf`](https://github.com/PostHog/posthog-js/commit/6b0aabff893e44d1710b7d122a68bf023f4e0bd5) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: move the user-agent-utils from the browser to the core package
  (2025-12-17)

## 1.8.0

### Minor Changes

- [#2774](https://github.com/PostHog/posthog-js/pull/2774) [`2603a8d`](https://github.com/PostHog/posthog-js/commit/2603a8d6e1021cd8f84e8b61be77ce268435ebde) Thanks [@adboio](https://github.com/adboio)! - fix survey text color on react native
  (2025-12-16)

## 1.7.1

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

## 1.7.0

### Minor Changes

- [#2603](https://github.com/PostHog/posthog-js/pull/2603) [`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0) Thanks [@dmarticus](https://github.com/dmarticus)! - add $feature_flag_evaluated_at properties to $feature_flag_called events
  (2025-12-03)

## 1.6.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

## 1.5.6

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)

## 1.5.5

### Patch Changes

- [#2589](https://github.com/PostHog/posthog-js/pull/2589) [`83f5d07`](https://github.com/PostHog/posthog-js/commit/83f5d07e4ae8c2ae5c6926858b6095ebbfaf319f) Thanks [@hpouillot](https://github.com/hpouillot)! - export logger creation
  (2025-11-20)

## 1.5.4

### Patch Changes

- [#2587](https://github.com/PostHog/posthog-js/pull/2587) [`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288) Thanks [@hpouillot](https://github.com/hpouillot)! - export log level type
  (2025-11-20)

## 1.5.3

### Patch Changes

- [#2575](https://github.com/PostHog/posthog-js/pull/2575) [`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab) Thanks [@hpouillot](https://github.com/hpouillot)! - fix frame platform property for $exception events
  (2025-11-19)

## 1.5.2

### Patch Changes

- [#2552](https://github.com/PostHog/posthog-js/pull/2552) [`87f9604`](https://github.com/PostHog/posthog-js/commit/87f96047739e67b847fe22137b97fc57f405b8d9) Thanks [@hpouillot](https://github.com/hpouillot)! - expose binary path resolution

## 1.5.1

### Patch Changes

- [#2540](https://github.com/PostHog/posthog-js/pull/2540) [`d8d98c9`](https://github.com/PostHog/posthog-js/commit/d8d98c95f24b612110dbf52d228c0c3bd248cd58) Thanks [@hpouillot](https://github.com/hpouillot)! - escape cli args and path in shell mode

## 1.5.0

### Minor Changes

- [#2520](https://github.com/PostHog/posthog-js/pull/2520) [`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606) Thanks [@lricoy](https://github.com/lricoy)! - Add bot pageview collection behind preview flag. Enables tracking bot traffic as `$bot_pageview` events when the `__preview_capture_bot_pageviews` flag is enabled.

## 1.4.0

### Minor Changes

- [#2502](https://github.com/PostHog/posthog-js/pull/2502) [`751b440`](https://github.com/PostHog/posthog-js/commit/751b44040c4c0c55a19df2ad0e5f215943620e51) Thanks [@pauldambra](https://github.com/pauldambra)! - fix: bucketed rate limiter can calculate tokens without a timer

## 1.3.1

### Patch Changes

- [#2478](https://github.com/PostHog/posthog-js/pull/2478) [`e0a6fe0`](https://github.com/PostHog/posthog-js/commit/e0a6fe013b5a1e92a6e7685f35f715199b716b34) Thanks [@hpouillot](https://github.com/hpouillot)! - remove some export from main core

## 1.3.0

### Minor Changes

- [#2417](https://github.com/PostHog/posthog-js/pull/2417) [`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa) Thanks [@dmarticus](https://github.com/dmarticus)! - feat: Add evaluation environments support for feature flags

  This PR adds base support for evaluation environments in the core library, allowing SDKs that extend the core to specify which environment tags their SDK instance should use when evaluating feature flags.

  The core library now handles sending the `evaluation_environments` parameter to the feature flags API when configured.

### Patch Changes

- [#2431](https://github.com/PostHog/posthog-js/pull/2431) [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682) Thanks [@marandaneto](https://github.com/marandaneto)! - fix: remove deprecated attribute $exception_personURL from exception events

## 1.2.4

### Patch Changes

- [#2419](https://github.com/PostHog/posthog-js/pull/2419) [`10da2ee`](https://github.com/PostHog/posthog-js/commit/10da2ee0b8862ad0e32b68e452fae1bc77620bbf) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - move binary calling logic to core package

## 1.2.3

### Patch Changes

- [#2414](https://github.com/PostHog/posthog-js/pull/2414) [`e19a384`](https://github.com/PostHog/posthog-js/commit/e19a384468d722c12f4ef21feb684da31f9dcd3b) Thanks [@hpouillot](https://github.com/hpouillot)! - create a common logger for node and react-native

## 1.2.2

### Patch Changes

- [#2370](https://github.com/PostHog/posthog-js/pull/2370) [`5820942`](https://github.com/PostHog/posthog-js/commit/582094255fa87009b02a4e193c3e63ef4621d9d0) Thanks [@hpouillot](https://github.com/hpouillot)! - remove testing export

## 1.2.1

### Patch Changes

- [#2356](https://github.com/PostHog/posthog-js/pull/2356) [`caecb94`](https://github.com/PostHog/posthog-js/commit/caecb94493f6b85003ecbd6750a81e27139b1fa5) Thanks [@hpouillot](https://github.com/hpouillot)! - update error properties builder

## 1.2.0

### Minor Changes

- [#2348](https://github.com/PostHog/posthog-js/pull/2348) [`ac48d8f`](https://github.com/PostHog/posthog-js/commit/ac48d8fda3a4543f300ced705bce314a206cce6f) Thanks [@hpouillot](https://github.com/hpouillot)! - chore: align js syntax with package support

## 1.1.0

### Minor Changes

- [#2330](https://github.com/PostHog/posthog-js/pull/2330) [`da07e41`](https://github.com/PostHog/posthog-js/commit/da07e41ac2307803c302557a12b459491657a75f) Thanks [@hpouillot](https://github.com/hpouillot)! - add error tracking processing

## 1.0.2

### Patch Changes

- [#2243](https://github.com/PostHog/posthog-js/pull/2243) [`1981815`](https://github.com/PostHog/posthog-js/commit/19818159b7074098150bc79cfa2962761a14cb46) Thanks [@hpouillot](https://github.com/hpouillot)! - add promise queue

## 1.0.1

### Patch Changes

- [#2219](https://github.com/PostHog/posthog-js/pull/2219) [`44d10c4`](https://github.com/PostHog/posthog-js/commit/44d10c46c5378fa046320b7c50bd046eb1e75994) Thanks [@daibhin](https://github.com/daibhin)! - provide utils methods
