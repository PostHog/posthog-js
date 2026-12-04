# Nuxt

@posthog/nuxt, the Nuxt module that wires posthog-js and posthog-node into a Nuxt app and uploads sourcemaps.

## invariants

- With `clientLoading: 'lazy'`, the client plugin never imports `posthog-js` statically, so it stays out of the entry chunk; it loads and initializes `posthog-js` from `onNuxtReady`.
- `$posthog()` returns `undefined` until the lazily loaded client initializes, and feature flag composables update once it does.
- `useQueuedPostHog()` exposes only methods callers can use without relying on a return value, typed as returning nothing; with lazy loading it queues up to 100 calls before `posthog-js` initializes, always keeping consent, identity, group, and recording calls, and replays them in order after `init`; the same handle forwards to the client afterwards.
