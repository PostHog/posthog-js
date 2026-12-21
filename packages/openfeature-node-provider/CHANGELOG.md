# @posthog/openfeature-node-provider

## 0.3.1

### Patch Changes

- [#6300](https://github.com/PostHog/posthog-js/pull/6300) [`42681b5`](https://github.com/PostHog/posthog-js/commit/42681b543a3accd828970219884a7028537bf4a2) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop printing the error when `initialize()` can't preload flags, since an error from a flag definition cache provider can carry its credentials. The warning now points to the client's `error` event for the details.
  (2026-12-21)

## 0.3.0

### Minor Changes

- [#6071](https://github.com/PostHog/posthog-js/pull/6071) [`211b144`](https://github.com/PostHog/posthog-js/commit/211b144a69d87dfbfb1c63959bcc597db6f24274) Thanks [@marandaneto](https://github.com/marandaneto)! - `@posthog/nuxt` and `@posthog/convex` now depend on posthog-node 6, which sends events through PostHog's v1 capture API. If you set the host (Nuxt `host`, Convex `POSTHOG_HOST`) to your own reverse proxy, the proxy must forward `/i/v1/analytics/events` and pass the `Authorization` header through before you upgrade. A proxy that only forwards `/batch/` drops every event without an error. Forward only the PostHog project token in `Authorization`, and strip any other value, such as session tokens your app adds to its own requests. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.

  `@posthog/nuxt` removes the deprecated `sourcemaps.envId`, `sourcemaps.version` and `sourcemaps.project` options. Use `projectId`, `releaseVersion` and `releaseName` instead. A build that still sets one of them fails before uploading anything.

  `@posthog/nuxt` exception autocapture reads `disableCaptureUrlHashes` (and still the deprecated `disable_capture_url_hashes`), and sends the `process_person_profile: false` event option so a registered option cannot turn on person processing. `@posthog/convex` keeps posthog-node 5's rules for event properties: it always labels its events `posthog-convex`, keeps GeoIP off unless the call passes `disableGeoip: false`, and lets explicit `groups` replace a `$groups` property. Its `identify` action now calls posthog-node's `identifyImmediate()`. Read the posthog-node 6.0.0 migration guide before you upgrade `@posthog/convex` too: PostHog now drops an event whose distinct ID or event name is over 200 UTF-8 bytes, where posthog-node 5 shortened the distinct ID and kept the event. Following posthog-node 6, `captureException` ignores exception properties the SDK owns, such as `$exception_list` and `$exception_level`, in `additionalProperties` or a `beforeSend` result. To keep sensitive details out of PostHog, remove them from the error before passing it to `captureException`.

  `@posthog/openfeature-node-provider` accepts `posthog-node` `^5.21.2 || ^6.0.0` as a peer dependency, so it no longer allows a future posthog-node 7. (2026-12-08)

## 0.2.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0

## 0.1.3

### Patch Changes

- [#5252](https://github.com/PostHog/posthog-js/pull/5252) [`503c3ea`](https://github.com/PostHog/posthog-js/commit/503c3ea1ee79d3ff8c6cce90c9e455a0455af50a) Thanks [@andehen](https://github.com/andehen)! - When `sendFeatureFlagEvents` is not set, follow the posthog-node client's `sendFeatureFlagEvent` option instead of always sending `$feature_flag_called` events.
  (2026-10-28)
- Updated dependencies [[`503c3ea`](https://github.com/PostHog/posthog-js/commit/503c3ea1ee79d3ff8c6cce90c9e455a0455af50a)]:
  - posthog-node@5.59.0

## 0.1.2

### Patch Changes

- [#5099](https://github.com/PostHog/posthog-js/pull/5099) [`e3955f8`](https://github.com/PostHog/posthog-js/commit/e3955f894d583dcda1da41b7580b002db924e552) Thanks [@marandaneto](https://github.com/marandaneto)! - Expose feature flag evaluation reasons and preserve them in OpenFeature resolution metadata.
  (2026-09-25)
- Updated dependencies [[`e3955f8`](https://github.com/PostHog/posthog-js/commit/e3955f894d583dcda1da41b7580b002db924e552)]:
  - posthog-node@5.54.0

## 0.1.1

### Patch Changes

- [#4785](https://github.com/PostHog/posthog-js/pull/4785) [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify feature flag return-value terminology across SDK APIs. A `false` value is a conclusive off evaluation, while `undefined` means no evaluation is available. Remote evaluation omits globally inactive flags, whereas backend local evaluation can resolve cached inactive definitions to `false`.
  (2026-09-07)
- Updated dependencies [[`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829)]:
  - posthog-node@5.51.7

## 0.1.0

### Minor Changes

- [#3994](https://github.com/PostHog/posthog-js/pull/3994) [`759b66f`](https://github.com/PostHog/posthog-js/commit/759b66fdcf7377f5c836429b73f67e5056f00c42) Thanks [@gustavohstrassburger](https://github.com/gustavohstrassburger)! - Initial release of the official PostHog provider for the OpenFeature server SDK, backed by `posthog-node`.
  (2026-07-09)
