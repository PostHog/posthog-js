---
'@posthog/plugin-utils': patch
'@posthog/rollup-plugin': patch
'@posthog/webpack-plugin': patch
'@posthog/nextjs-config': patch
'@posthog/nuxt': patch
---

A build no longer fails when hog has no credentials, such as before `hog auth login`: it skips the source map upload, still deletes the maps when `deleteAfterUpload` is on, and keeps building whatever `failOnError` says.
