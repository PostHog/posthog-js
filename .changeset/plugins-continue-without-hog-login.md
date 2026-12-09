---
'@posthog/plugin-utils': patch
'@posthog/rollup-plugin': patch
'@posthog/webpack-plugin': patch
'@posthog/nextjs-config': patch
'@posthog/nuxt': patch
---

A build no longer fails when it gives hog no credentials, such as before `hog auth login` or in a pull-request build without the key: it skips the source map upload, deletes the maps when `deleteAfterUpload` is on, and keeps building whatever `failOnError` says. A build that sets a personal API key still follows `failOnError` when hog stops for a person, because the key needs fixing. Maps that were neither uploaded nor deleted now stop the build in the rollup plugin and Nuxt too, Nuxt also deletes server maps that weren't uploaded, and the webpack plugin deletes a map that `output.sourceMapFilename` put in another folder.
