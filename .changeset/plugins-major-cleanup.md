---
'@posthog/plugin-utils': major
'@posthog/nextjs-config': major
'@posthog/rollup-plugin': major
'@posthog/webpack-plugin': major
---

- `withPostHogConfig` is typed as the async config function it returns, not `NextConfig`. Code that reads or sets `NextConfig` fields on the result, such as `withPostHogConfig(...).webpack`, now fails to compile. Spreading the result or passing it to another wrapper can still compile, but it drops the PostHog build hooks, so make `withPostHogConfig(...)` the outermost wrapper in `next.config`.
- `@posthog/nextjs-config` keeps deleted server source maps out of output file tracing on Next 13.2 to 14 as well, where Next reads the setting under `experimental`. Before, only Next 15 and later got the exclusion.
- `@posthog/rollup-plugin` handles a failed upload like the webpack plugin. With `deleteAfterUpload`, it deletes the JS and CSS source maps so they don't ship, then fails the build. Set the new `sourcemaps.failOnError: false` to log the error and continue instead. Watch builds always log and keep running. A release that can't be resolved is handled the same way, instead of failing the build mid-render.
- With `deleteAfterUpload`, `@posthog/rollup-plugin` also deletes `.css.map` files after a successful upload, as the webpack plugin does. A build that skips the upload for missing credentials now deletes every JS and CSS map, including maps with a custom `sourcemapFileNames`, not only `<chunk>.js.map`.
- `@posthog/rollup-plugin` declares an `exports` map, so only the package root and `package.json` can be imported. Deep imports such as `@posthog/rollup-plugin/dist/index.js` stop resolving.
- `@posthog/plugin-utils` no longer exports `buildSourcemapCliArgs`, `spawnLocalCapture` or `CapturedRun`. `sourcemaps.failOnError` moves into its shared config, and `ResolvedPluginConfig.sourcemaps.failOnError`, which `@posthog/webpack-plugin` re-exports, is now a required `boolean`.
