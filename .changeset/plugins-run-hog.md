---
'@posthog/plugin-utils': minor
'@posthog/webpack-plugin': minor
'@posthog/rollup-plugin': minor
'@posthog/nextjs-config': minor
'@posthog/nuxt': minor
---

No API key needed in CI with OIDC: the sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli, so `personalApiKey` is optional after `hog ci setup`
