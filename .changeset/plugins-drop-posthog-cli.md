---
'@posthog/plugin-utils': major
'@posthog/webpack-plugin': major
'@posthog/rollup-plugin': major
'@posthog/nextjs-config': major
'@posthog/nuxt': major
---

The sourcemap plugins drop the posthog-cli compatibility paths they kept while moving to hog, and the options that were already deprecated. See the [migration guide](https://posthog.com/docs/cli/migrating) before you upgrade.

- A `cliBinaryPath` that points at posthog-cli now fails the build. Point it at hog, or remove it to use the hog the plugin installs.
- The plugins no longer read posthog-cli's environment variables. Rename `POSTHOG_CLI_DRY_RUN` to `HOG_DRY_RUN`, `POSTHOG_CLIENT_RATE_LIMIT` to `HOG_RATE_LIMIT`, `POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY` to `HOG_UPLOAD_CONCURRENCY`, `POSTHOG_RELEASE_MODE` to `HOG_RELEASE_MODE` and `POSTHOG_HOME` to `HOG_HOME`.
- Every PostHog Cloud build uploads to the app host (`us.posthog.com` or `eu.posthog.com`), including builds with a personal API key. If your build's network only allows `us.i.posthog.com` or `eu.i.posthog.com`, allow the app host for your region before you upgrade.
- The webpack, Rollup and Next.js plugins remove `envId`, `sourcemaps.project` and `sourcemaps.version`, as `@posthog/nuxt` 2.0.0 already did. Use `projectId`, `sourcemaps.releaseName` and `sourcemaps.releaseVersion`. A build that still sets one fails before uploading anything.
- `@posthog/rollup-plugin` exports its options type as `PluginConfig`, not `PostHogRollupPluginOptions`.
- `@posthog/plugin-utils` removes `resolveBinaryPath`, `buildLocalBinaryPaths` and the `cwd` option of `resolveConfig`.
- The plugins get hog through `@posthog/plugin-utils` and no longer depend on `hog` directly.
