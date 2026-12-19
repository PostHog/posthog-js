---
'@posthog/nextjs-config': patch
'@posthog/webpack-plugin': patch
---

Mark `posthog-js` in `@posthog/nextjs-config` and `webpack` in `@posthog/webpack-plugin` as optional peer dependencies so `@posthog/next` apps install and type-check without peer warnings.
