---
'@posthog/nuxt': patch
---

Fail `nuxt dev` and `nuxt build` when `clientConfig` or `serverConfig` contains a function such as `before_send`, which Nuxt dropped without an error
