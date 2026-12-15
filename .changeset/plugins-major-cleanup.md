---
'@posthog/plugin-utils': major
'@posthog/nextjs-config': major
'@posthog/rollup-plugin': major
---

- `withPostHogConfig` is typed as the async config function it returns, not `NextConfig`. Code that spreads or merges the result into another config now fails to compile, because doing that drops the PostHog build hooks. Make `withPostHogConfig(...)` the outermost wrapper in `next.config`.
- `@posthog/rollup-plugin` handles a failed upload like the webpack plugin. With `deleteAfterUpload`, it deletes the JS and CSS source maps so they don't ship, then fails the build. Set the new `sourcemaps.failOnError: false` to log the error and continue instead. Watch builds always log and keep running. A release that can't be resolved is handled the same way, instead of failing the build mid-render.
- `@posthog/plugin-utils` no longer exports `buildSourcemapCliArgs`, `spawnLocalCapture` or `CapturedRun`, and `sourcemaps.failOnError` moves into its shared config.
