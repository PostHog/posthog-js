---
'@posthog/plugin-utils': major
'@posthog/nextjs-config': major
---

- `withPostHogConfig` is typed as the async config function it returns, not `NextConfig`. Code that spreads or merges the result into another config now fails to compile, because doing that drops the PostHog build hooks. Make `withPostHogConfig(...)` the outermost wrapper in `next.config`.
- `@posthog/plugin-utils` no longer exports `buildSourcemapCliArgs`, `spawnLocalCapture` or `CapturedRun`.
