# @posthog/browser

## 0.8.11

### Patch Changes

- [`17d9355`](https://github.com/PostHog/posthog-js/commit/17d9355a3760c9443f6f8e0f62674fe4e19050d7) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay records a cleared masked field as empty instead of showing its default value
  (2026-12-31)

- [#6368](https://github.com/PostHog/posthog-js/pull/6368) [`8729a97`](https://github.com/PostHog/posthog-js/commit/8729a9701754635a41c5020ade35e784f7fc3bc5) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay masks inputs whose `autocomplete` is a password or a one-time code
  (2026-12-31)

- [#6358](https://github.com/PostHog/posthog-js/pull/6358) [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay masks the value of `ph-ignore-input` fields in snapshots
  (2026-12-31)

- [#6372](https://github.com/PostHog/posthog-js/pull/6372) [`30f4225`](https://github.com/PostHog/posthog-js/commit/30f4225a8ee35d6f7b9cabfc8bb6c094ed6b7cd9) Thanks [@pauldambra](https://github.com/pauldambra)! - Session replay no longer records the value of a blocked radio button when another one in its group is picked
  (2026-12-31)
- Updated dependencies [[`8729a97`](https://github.com/PostHog/posthog-js/commit/8729a9701754635a41c5020ade35e784f7fc3bc5), [`708a5a8`](https://github.com/PostHog/posthog-js/commit/708a5a81bdb29be556bd4732388c5d86de344e19)]:
  - @posthog/types@1.430.3
  - @posthog/browser-common@0.17.1

## 0.8.10

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/browser-common@0.17.0

## 0.8.9

### Patch Changes

- [#6286](https://github.com/PostHog/posthog-js/pull/6286) [`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416) Thanks [@itsvedantkumar](https://github.com/itsvedantkumar)! - `posthog.reset()` now also clears which surveys were abandoned, so the next person on the same browser sends `survey abandoned` when they leave a survey half answered, even if the previous person already abandoned it.
  (2026-12-30)
- Updated dependencies [[`151ccdd`](https://github.com/PostHog/posthog-js/commit/151ccdd8f2b617758c8adcf32ee1a8d0e6d0d416)]:
  - @posthog/browser-common@0.16.21

## 0.8.8

### Patch Changes

- [#6401](https://github.com/PostHog/posthog-js/pull/6401) [`ccc761c`](https://github.com/PostHog/posthog-js/commit/ccc761c06e74d8e846a5e0e1cff4cb295951ec84) Thanks [@Aubaid12](https://github.com/Aubaid12)! - Keep refilling the client rate limit after the system clock moves backward
  (2026-12-29)

## 0.8.7

### Patch Changes

- [#6394](https://github.com/PostHog/posthog-js/pull/6394) [`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6) Thanks [@cavalcanticampos](https://github.com/cavalcanticampos)! - fix: treat `Object.prototype` keys such as `constructor` as unknown property filter operators
  (2026-12-28)
- Updated dependencies [[`b309b9d`](https://github.com/PostHog/posthog-js/commit/b309b9dc064678a6ef014540fd0e8b5283193bb6)]:
  - @posthog/browser-common@0.16.20

## 0.8.6

### Patch Changes

- [#6355](https://github.com/PostHog/posthog-js/pull/6355) [`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af) Thanks [@ioannisj](https://github.com/ioannisj)! - Extend credit card redaction to Mastercard 2-series prefixes (2221-2720) and 19-digit Visa PANs, and require Luhn validation for whole-value autocapture card matches so Luhn-invalid IDs are preserved
  (2026-12-24)
- Updated dependencies [[`e7fe6dd`](https://github.com/PostHog/posthog-js/commit/e7fe6dd5eef8093a7ab85c7220f1b62f6d0299af)]:
  - @posthog/browser-common@0.16.19

## 0.8.5

### Patch Changes

- [#6271](https://github.com/PostHog/posthog-js/pull/6271) [`c847a30`](https://github.com/PostHog/posthog-js/commit/c847a30bc4a28e362ce7dfc419245c3debd86be1) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Stop copy and cut autocapture (`capture_copied_text`) from sending the selected text when the selection includes a `ph-no-capture` or `ph-sensitive` element.
  (2026-12-18)
- Updated dependencies [[`c847a30`](https://github.com/PostHog/posthog-js/commit/c847a30bc4a28e362ce7dfc419245c3debd86be1)]:
  - @posthog/browser-common@0.16.15

## 0.8.4

### Patch Changes

- [#6237](https://github.com/PostHog/posthog-js/pull/6237) [`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722) Thanks [@marandaneto](https://github.com/marandaneto)! - docs: explain that setPersonProperties before identify creates a billed person profile under identified_only
  (2026-12-17)
- Updated dependencies [[`73cbf77`](https://github.com/PostHog/posthog-js/commit/73cbf77e857320495ea959402e27fdffa29aa722)]:
  - @posthog/types@1.430.1

## 0.8.3

### Patch Changes

- [#6172](https://github.com/PostHog/posthog-js/pull/6172) [`5e622a6`](https://github.com/PostHog/posthog-js/commit/5e622a600640807faf4232176c060e118e475eb0) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop sending `$feature_flag_called` and `$experiment_exposure` when surveys and product tours check their linked, targeting and feature flags, and when session replay evaluates its linked flag or a trigger group flag. These internal reads no longer count users as exposed to an experiment on those flags. This reverts the replay flag read added in 1.458.0.
  (2026-12-14)
- Updated dependencies [[`5e622a6`](https://github.com/PostHog/posthog-js/commit/5e622a600640807faf4232176c060e118e475eb0)]:
  - @posthog/browser-common@0.16.5

## 0.8.2

### Patch Changes

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Forward the `expires_at` of signed identity claims to conversations, so the server can verify claims that it signs with an expiry.
  (2026-12-10)

- [#6152](https://github.com/PostHog/posthog-js/pull/6152) [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f) Thanks [@willwearing](https://github.com/willwearing)! - Keep the signed identity and Conversations widget requests out of session recordings, including behind a reverse proxy path or a `rewriteRequestPath` hook. Clear the widget's ticket list when the identity changes, and drop Conversations responses that arrive for the previous identity.
  (2026-12-10)
- Updated dependencies [[`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f), [`79225af`](https://github.com/PostHog/posthog-js/commit/79225af498bfd3d2fb9c2a4176906c978a60ec6f)]:
  - @posthog/browser-common@0.16.4
  - @posthog/types@1.428.2

## 0.8.1

### Patch Changes

- [#6118](https://github.com/PostHog/posthog-js/pull/6118) [`26b5a33`](https://github.com/PostHog/posthog-js/commit/26b5a3325292c2142a4e1728d04e5effb867b17f) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fix surveys sending two completed `survey sent` events when a visitor quickly taps two auto-submitting choices or double-clicks Submit.
  (2026-12-09)
- Updated dependencies [[`26b5a33`](https://github.com/PostHog/posthog-js/commit/26b5a3325292c2142a4e1728d04e5effb867b17f)]:
  - @posthog/browser-common@0.16.1

## 0.8.0

### Minor Changes

- [#6028](https://github.com/PostHog/posthog-js/pull/6028) [`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545) Thanks [@ioannisj](https://github.com/ioannisj)! - Send `$feature_flag_called` when session replay evaluates its linked flag or a trigger group flag, so the flag's Usage tab counts replay reads. This can count users as exposed to an experiment on that flag.
  (2026-12-08)

### Patch Changes

- [#6094](https://github.com/PostHog/posthog-js/pull/6094) [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop autocapture from capturing card numbers grouped by spaces in element text, attribute values and copied text. Autocapture now leaves out element text and attribute values longer than 100,000 characters.
  (2026-12-08)
- Updated dependencies [[`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545), [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e), [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e)]:
  - @posthog/browser-common@0.16.0

## 0.7.3

### Patch Changes

- [#6091](https://github.com/PostHog/posthog-js/pull/6091) [`af373ff`](https://github.com/PostHog/posthog-js/commit/af373ff252807a7017271b8da9f3a46530b42e48) Thanks [@ioannisj](https://github.com/ioannisj)! - Autocapture no longer captures the text, link URL, or most attributes of elements inside a `contenteditable` element, including parts of it marked `contenteditable="false"`. `contenteditable=""` and `contenteditable="plaintext-only"` count as editable. `data-ph-capture-attribute-*` values are still captured. Content slotted into an editor inside a closed shadow root can't be detected, so set `ph-no-capture` on the host element to exclude it.
  (2026-12-07)
- Updated dependencies [[`af373ff`](https://github.com/PostHog/posthog-js/commit/af373ff252807a7017271b8da9f3a46530b42e48)]:
  - @posthog/browser-common@0.15.7

## 0.7.2

### Patch Changes

- [#6054](https://github.com/PostHog/posthog-js/pull/6054) [`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Mask configured personal-data URL query parameters even when their keys are percent-encoded or `+`-encoded.
  (2026-12-04)
- Updated dependencies [[`f36bb04`](https://github.com/PostHog/posthog-js/commit/f36bb04882626563bcc35ba30c7f85933dbb6c37)]:
  - @posthog/browser-common@0.15.4

## 0.7.1

### Patch Changes

- [#5991](https://github.com/PostHog/posthog-js/pull/5991) [`38426a3`](https://github.com/PostHog/posthog-js/commit/38426a37bd194c39209958eb06bfca261003f2e2) Thanks [@ioannisj](https://github.com/ioannisj)! - Stop a stale feature flag cache from reloading flags in a loop when `onFeatureFlags` callbacks read flags and the flags response leaves the cache stale
  (2026-12-02)
- Updated dependencies [[`38426a3`](https://github.com/PostHog/posthog-js/commit/38426a37bd194c39209958eb06bfca261003f2e2)]:
  - @posthog/browser-common@0.15.1

## 0.7.0

### Minor Changes

- [#5792](https://github.com/PostHog/posthog-js/pull/5792) [`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add error tracking to `@posthog/browser`.
  (2026-12-01)

- [#5794](https://github.com/PostHog/posthog-js/pull/5794) [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add session recording to `@posthog/browser`.
  (2026-12-01)

- [#5793](https://github.com/PostHog/posthog-js/pull/5793) [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add toolbar loading, conversations and a client-level `uiHost` option to `@posthog/browser`.
  (2026-12-01)

- [#5791](https://github.com/PostHog/posthog-js/pull/5791) [`f78fc84`](https://github.com/PostHog/posthog-js/commit/f78fc84e6bf1e9690e301605c7bd9c3afb63b489) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add tracing headers to `@posthog/browser`.
  (2026-12-01)

- [#5790](https://github.com/PostHog/posthog-js/pull/5790) [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add web vitals capture to `@posthog/browser`.
  (2026-12-01)

### Patch Changes

- Updated dependencies [[`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b), [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985), [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f), [`f78fc84`](https://github.com/PostHog/posthog-js/commit/f78fc84e6bf1e9690e301605c7bd9c3afb63b489), [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2), [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59)]:
  - @posthog/browser-common@0.15.0

## 0.6.1

### Patch Changes

- [#5772](https://github.com/PostHog/posthog-js/pull/5772) [`e6b10dc`](https://github.com/PostHog/posthog-js/commit/e6b10dc87febb5f5c95a1b580eef859beb3c7f62) Thanks [@Vivek1898](https://github.com/Vivek1898)! - Stop counting the browser's forwarded click from a `<label>` as a second click, so clicking a label no longer triggers a false rage click
  (2026-11-25)
- Updated dependencies [[`e6b10dc`](https://github.com/PostHog/posthog-js/commit/e6b10dc87febb5f5c95a1b580eef859beb3c7f62)]:
  - @posthog/browser-common@0.14.2

## 0.6.0

### Minor Changes

- [#5789](https://github.com/PostHog/posthog-js/pull/5789) [`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add local flag property overrides, flag read controls, early-access features and `onActiveMatchingSurveysChanged` to `@posthog/browser`, and load its feature flags while capture is opted out as `posthog-js` does.
  (2026-11-25)

- [#5788](https://github.com/PostHog/posthog-js/pull/5788) [`18aa40f`](https://github.com/PostHog/posthog-js/commit/18aa40ff0d349086c255e0308cd2507aad6df481) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add explicit consent status and clearing, a setup `bootstrap` option, reset options with device-ID replacement and bootstrap, `onSessionId` subscriptions, and opt-in cookie persistence for cross-subdomain identity. `reset()` now also forgets the stored consent choice, as posthog-js does.

  Session and window IDs are now UUIDv7, as in posthog-js. (2026-11-25)

- [#5787](https://github.com/PostHog/posthog-js/pull/5787) [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `setConfig()` and `debug()`, immediate per-event delivery, and `getPageViewId()` to `@posthog/browser`.
  (2026-11-25)

### Patch Changes

- Updated dependencies [[`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906), [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1)]:
  - @posthog/browser-common@0.14.0

## 0.5.0

### Minor Changes

- [#5786](https://github.com/PostHog/posthog-js/pull/5786) [`45ddd74`](https://github.com/PostHog/posthog-js/commit/45ddd74f9ec33cf08ed40451243db6e87a5703f1) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Make the client the single extension host: analytics operations, including the group and person methods, move onto the client.

  Breaking for 0.4.x users: the `@posthog/browser/analytics` export, `posthog.analytics`, the `analytics: false` option and the `IPostHogInternal` type are removed. Call `capture()`, `identify()`, `register()` and the other analytics methods on the client, configure scheduling and person profiles through the `analytics` option, and type extension hosts as `IPostHog`. Capture can no longer be left out: both entrypoints, including `/core` with only flags and root `analytics: false`, now send the initial `$pageview` (unless `capturePageview: false`) and `$feature_flag_called` on flag reads. Registered super properties, person-profile enablement and flag and survey caches persisted by 0.4.x are not carried over. See the package README's "Migrating from the analytics extension" section. (2026-11-24)

## 0.4.2

### Patch Changes

- Updated dependencies [[`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b)]:
  - @posthog/browser-common@0.13.0
  - @posthog/types@1.427.1

## 0.4.1

### Patch Changes

- [#5668](https://github.com/PostHog/posthog-js/pull/5668) [`6b5843e`](https://github.com/PostHog/posthog-js/commit/6b5843e0b203e5cf3f80010d95d65c5b1b6f4a20) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Reorganize browser SDK modules while retaining supported package import paths.
  (2026-11-16)

## 0.4.0

### Minor Changes

- [#5693](https://github.com/PostHog/posthog-js/pull/5693) [`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat failed flag evaluations as unavailable: Node `getFeatureFlag()`/`isFeatureEnabled()` return `undefined`, `getAllFlags()` omits failed keys, and no failed values or payloads are exposed.
  (2026-11-15)

### Patch Changes

- Updated dependencies [[`d8389d7`](https://github.com/PostHog/posthog-js/commit/d8389d7a4e7070e26c3baab96b77f8c0607df82a)]:
  - @posthog/browser-common@0.12.0

## 0.3.0

### Minor Changes

- [#5656](https://github.com/PostHog/posthog-js/pull/5656) [`54908e4`](https://github.com/PostHog/posthog-js/commit/54908e402abec6ad46c7a07e0b56b1585fec74f8) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add persistent event properties through analytics `register`, `registerOnce`, `unregister`, and `getProperty`, with snapshot isolation and per-event override precedence.
  (2026-11-14)

- [#5657](https://github.com/PostHog/posthog-js/pull/5657) [`52e926e`](https://github.com/PostHog/posthog-js/commit/52e926e1b069600025b1adfa21758de1a3035298) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add tab-scoped session event properties through `registerForSession` and `unregisterForSession`, with reload persistence and scope transitions tied to admitted Core sessions.
  (2026-11-14)

### Patch Changes

- [#5657](https://github.com/PostHog/posthog-js/pull/5657) [`52e926e`](https://github.com/PostHog/posthog-js/commit/52e926e1b069600025b1adfa21758de1a3035298) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Keep fresh session properties through expiry and omit root-level event serializer functions.
  (2026-11-14)

## 0.2.0

### Minor Changes

- [#5641](https://github.com/PostHog/posthog-js/pull/5641) [`8f7a250`](https://github.com/PostHog/posthog-js/commit/8f7a250c1c6c0c2683aaecba575e711a3d5801e0) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Move analytics operations to the analytics extension; see the [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/browser-next/README.md#migrating-to-analytics-owned-operations) for API and type replacements.
  (2026-11-13)

- [#5655](https://github.com/PostHog/posthog-js/pull/5655) [`110e377`](https://github.com/PostHog/posthog-js/commit/110e377768777526dee52eb7ff6a28f79c3fd735) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add `alias`, `groupIdentify`, and `resetGroups` analytics helpers, including group-only cleanup of membership and feature-flag context.
  (2026-11-13)

- [#5651](https://github.com/PostHog/posthog-js/pull/5651) [`fbab154`](https://github.com/PostHog/posthog-js/commit/fbab154231f10158c8e5afac7c31fb9fd518d0f0) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Add configurable person processing, defaulting to `identified_only`, and helpers for creating profiles, setting and unsetting person properties, and marking internal or test users.
  (2026-11-13)

- [#5651](https://github.com/PostHog/posthog-js/pull/5651) [`fbab154`](https://github.com/PostHog/posthog-js/commit/fbab154231f10158c8e5afac7c31fb9fd518d0f0) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Separate person-property changes from identification notifications and fix person-update deduplication.
  (2026-11-13)

- [#5650](https://github.com/PostHog/posthog-js/pull/5650) [`7552cce`](https://github.com/PostHog/posthog-js/commit/7552cce04d02d1b207a62d178ed2d05ed721d558) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Acquire browser products on demand and require explicit products for manual Core composition.
  (2026-11-13)

### Patch Changes

- [#5640](https://github.com/PostHog/posthog-js/pull/5640) [`ec79e8a`](https://github.com/PostHog/posthog-js/commit/ec79e8a47db0bff6de7f3fbcb3ef7bcd24991097) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Allow shared extensions to declare their host type while retaining the default client contract.
  (2026-11-13)
- Updated dependencies [[`ec79e8a`](https://github.com/PostHog/posthog-js/commit/ec79e8a47db0bff6de7f3fbcb3ef7bcd24991097)]:
  - @posthog/browser-common@0.11.0

## 0.1.1

### Patch Changes

- [#5488](https://github.com/PostHog/posthog-js/pull/5488) [`358a77e`](https://github.com/PostHog/posthog-js/commit/358a77e55f9a5597d2ec36e2fc61442d580110e6) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - A `$feature_flag_called` event that the client rate limit drops is now sent again at the next capture. Before, the flag was marked as reported and its exposure was lost.
  (2026-11-04)
- Updated dependencies [[`358a77e`](https://github.com/PostHog/posthog-js/commit/358a77e55f9a5597d2ec36e2fc61442d580110e6)]:
  - @posthog/browser-common@0.10.6

## 0.1.0

### Minor Changes

- [#5397](https://github.com/PostHog/posthog-js/pull/5397) [`5a21286`](https://github.com/PostHog/posthog-js/commit/5a21286ec19a6c2ee37fe8ed2e585a2f2b8b3f5e) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Publish the experimental browser SDK as `@posthog/browser`.
  (2026-10-28)

## 0.0.4

### Patch Changes

- Updated dependencies [[`950d034`](https://github.com/PostHog/posthog-js/commit/950d03423605d1567c90a3f27f50d4603a89ae45)]:
  - @posthog/browser-common@0.10.0
  - @posthog/types@1.418.0

## 0.0.3

### Patch Changes

- Updated dependencies [[`2828b6b`](https://github.com/PostHog/posthog-js/commit/2828b6bdbd33faddf77226c3e04c296823833315)]:
  - @posthog/browser-common@0.9.0

## 0.0.2

### Patch Changes

- Updated dependencies [[`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d)]:
  - @posthog/browser-common@0.8.0

## 0.0.1

### Patch Changes

- Updated dependencies [[`a895e7e`](https://github.com/PostHog/posthog-js/commit/a895e7ecf78e434e43958052096ac03aa4670e9d)]:
  - @posthog/browser-common@0.7.0
