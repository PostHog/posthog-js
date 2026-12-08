---
'@posthog/nuxt': major
'@posthog/convex': major
'@posthog/openfeature-node-provider': minor
---

`@posthog/nuxt` and `@posthog/convex` now depend on posthog-node 6, which sends events through PostHog's v1 capture API. If you set the host (Nuxt `host`, Convex `POSTHOG_HOST`) to your own reverse proxy, the proxy must forward `/i/v1/analytics/events` and pass the `Authorization` header through before you upgrade. A proxy that only forwards `/batch/` drops every event without an error. Forward only the PostHog project token in `Authorization`, and strip any other value, such as session tokens your app adds to its own requests. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.

`@posthog/nuxt` removes the deprecated `sourcemaps.envId`, `sourcemaps.version` and `sourcemaps.project` options. Use `projectId`, `releaseVersion` and `releaseName` instead. A build that still sets one of them fails before uploading anything.

`@posthog/nuxt` exception autocapture reads `disableCaptureUrlHashes` (and still the deprecated `disable_capture_url_hashes`), and sends the `process_person_profile: false` event option so a registered option cannot turn on person processing. `@posthog/convex` keeps posthog-node 5's rules for event properties: it always labels its events `posthog-convex`, keeps GeoIP off unless the call passes `disableGeoip: false`, and lets explicit `groups` replace a `$groups` property. Its `identify` action now calls posthog-node's `identifyImmediate()`. Read the posthog-node 6.0.0 migration guide before you upgrade `@posthog/convex` too: PostHog now drops an event whose distinct ID or event name is over 200 UTF-8 bytes, where posthog-node 5 shortened the distinct ID and kept the event. Following posthog-node 6, `captureException` ignores exception properties the SDK owns, such as `$exception_list` and `$exception_level`, in `additionalProperties` or a `beforeSend` result. To keep sensitive details out of PostHog, remove them from the error before passing it to `captureException`.

`@posthog/openfeature-node-provider` accepts `posthog-node` `^5.21.2 || ^6.0.0` as a peer dependency, so it no longer allows a future posthog-node 7.
