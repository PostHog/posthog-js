---
'@posthog/nuxt': minor
'@posthog/convex': minor
'@posthog/openfeature-node-provider': minor
---

Use posthog-node 6. `@posthog/nuxt` and `@posthog/convex` now depend on the workspace posthog-node, and `@posthog/openfeature-node-provider` requires `posthog-node` `^6.0.0` as a peer dependency. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.

`@posthog/nuxt` exception autocapture reads `disableCaptureUrlHashes` (and still the deprecated `disable_capture_url_hashes`), and sends the `process_person_profile: false` event option so a registered option cannot turn on person processing. `@posthog/convex` always labels its events `posthog-convex` and applies its `disableGeoip` argument, even when the event properties set `$lib` or `$geoip_disable`.
