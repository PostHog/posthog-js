---
'@posthog/nextjs-config': patch
'@posthog/webpack-plugin': patch
---

Honour `sourcemaps.failOnError: false` on Turbopack builds: a failed release resolution or sourcemap upload logs the error and continues the build, after deleting the maps that were not uploaded.
