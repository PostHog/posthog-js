---
'@posthog/nuxt': minor
---

Add `clientLoading: 'lazy'` to load posthog-js in a separate chunk after hydration instead of in the entry chunk. Until it loads, `usePostHog()` returns `undefined`, and autocapture, session recording and Vue error capture haven't started. Feature flag composables now also update when called in a Pinia store or another effect scope outside a component.
