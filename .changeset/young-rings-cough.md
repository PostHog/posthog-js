---
'@posthog/nuxt': patch
---

Fail `nuxt dev` and `nuxt build` when `clientConfig` or `serverConfig` contains a function such as `before_send`, a class instance, or a `RegExp`, which Nuxt dropped or changed without an error
