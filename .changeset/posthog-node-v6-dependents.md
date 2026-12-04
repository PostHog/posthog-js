---
'@posthog/nuxt': minor
'@posthog/convex': minor
'@posthog/openfeature-node-provider': minor
---

Use posthog-node 6. `@posthog/nuxt` and `@posthog/convex` now depend on the workspace posthog-node, and `@posthog/openfeature-node-provider` requires `posthog-node` `^6.0.0` as a peer dependency. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.
