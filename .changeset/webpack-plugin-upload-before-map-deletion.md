---
'@posthog/webpack-plugin': patch
'@posthog/nextjs-config': patch
---

The webpack plugin now uploads source maps as soon as webpack writes them, ahead of other plugins' steps at that point, and deletes them only when the build is done. Before, it uploaded at the end of the build, after a plugin such as Sentry's had already deleted the browser maps. A Next.js app that also uses `@sentry/nextjs` then uploaded no browser maps, its client stack traces stayed minified, and hog reported that it found no artifacts. Turbopack builds are unchanged.
