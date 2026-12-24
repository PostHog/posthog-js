# @posthog/plugin-utils

## 3.0.0

### Major Changes

- [#6204](https://github.com/PostHog/posthog-js/pull/6204) [`8ef0b78`](https://github.com/PostHog/posthog-js/commit/8ef0b783b26e36cbfb5aa816b71636bb09035389) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - The sourcemap plugins drop the posthog-cli compatibility paths they kept while moving to hog, and the options that were already deprecated. See the [migration guide](https://posthog.com/docs/cli/migrating) before you upgrade.
  - A `cliBinaryPath` that points at posthog-cli now fails the build. Point it at hog, or remove it to use the hog the plugin installs. With sourcemaps on, the webpack, Rollup and Next.js plugins check it when they load, so dev servers such as `next dev` and `vite` fail too.
  - The plugins no longer read posthog-cli's environment variables. Rename `POSTHOG_CLI_DRY_RUN` to `HOG_DRY_RUN`, `POSTHOG_CLIENT_RATE_LIMIT` to `HOG_RATE_LIMIT`, `POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY` to `HOG_UPLOAD_CONCURRENCY`, `POSTHOG_RELEASE_MODE` to `HOG_RELEASE_MODE` and `POSTHOG_HOME` to `HOG_HOME`. A build that turns `POSTHOG_CLI_DRY_RUN` on without setting `HOG_DRY_RUN` fails, so it can't upload by mistake. Values posthog-cli read as false, such as `0` or `false`, are ignored. The other old names are ignored without a warning.
  - Every PostHog Cloud build uploads to the app host (`us.posthog.com` or `eu.posthog.com`), including builds with a personal API key. If your build's network only allows `us.i.posthog.com` or `eu.i.posthog.com`, allow the app host for your region before you upgrade.
  - The webpack, Rollup and Next.js plugins remove `envId`, `sourcemaps.project` and `sourcemaps.version`, as `@posthog/nuxt` 2.0.0 already did. Use `projectId`, `sourcemaps.releaseName` and `sourcemaps.releaseVersion`. A config that still sets one fails when the plugin loads, including in dev servers and with sourcemaps off.
  - `@posthog/rollup-plugin` exports its options type as `PluginConfig`, not `PostHogRollupPluginOptions`.
  - `@posthog/plugin-utils` removes `resolveBinaryPath`, `buildLocalBinaryPaths` and the `cwd` option of `resolveConfig`.
  - The plugins get hog through `@posthog/plugin-utils` and no longer depend on `hog` directly. (2026-12-17)

- [#6205](https://github.com/PostHog/posthog-js/pull/6205) [`2c32820`](https://github.com/PostHog/posthog-js/commit/2c328206873c24e9c4e30479cd04a94cc9493585) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - - `withPostHogConfig` is typed as the async config function it returns, not `NextConfig`. Code that reads or sets `NextConfig` fields on the result, such as `withPostHogConfig(...).webpack`, now fails to compile. Spreading the result or passing it to another wrapper can still compile, but it drops the PostHog build hooks, so make `withPostHogConfig(...)` the outermost wrapper in `next.config`.
  - `@posthog/nextjs-config` keeps deleted server source maps out of output file tracing on Next 13.2 to 14 as well, where Next reads the setting under `experimental`. Before, only Next 15 and later got the exclusion.
  - `@posthog/rollup-plugin` handles a failed upload like the webpack plugin. With `deleteAfterUpload`, it deletes the JS and CSS source maps so they don't ship, then fails the build. Set the new `sourcemaps.failOnError: false` to log the error and continue instead. Watch builds always log and keep running. A release that can't be resolved is handled the same way, instead of failing the build mid-render.
  - With `deleteAfterUpload`, `@posthog/rollup-plugin` also deletes `.css.map` files after a successful upload, as the webpack plugin does. A build that skips the upload for missing credentials now deletes every JS and CSS map, including maps with a custom `sourcemapFileNames`, not only `<chunk>.js.map`.
  - `@posthog/rollup-plugin` declares an `exports` map, so only the package root and `package.json` can be imported. Deep imports such as `@posthog/rollup-plugin/dist/index.js` stop resolving.
  - `@posthog/plugin-utils` no longer exports `buildSourcemapCliArgs`, `spawnLocalCapture` or `CapturedRun`. `sourcemaps.failOnError` moves into its shared config, and `ResolvedPluginConfig.sourcemaps.failOnError`, which `@posthog/webpack-plugin` re-exports, is now a required `boolean`. (2026-12-17)

## 2.2.1

### Patch Changes

- [#6121](https://github.com/PostHog/posthog-js/pull/6121) [`9c1a810`](https://github.com/PostHog/posthog-js/commit/9c1a810df00b18351753a095708cc3c3137b51dd) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - A build no longer fails when it gives hog no credentials, such as before `hog auth login` or in a pull-request build without the key: it skips the source map upload, deletes the maps when `deleteAfterUpload` is on, and keeps building whatever `failOnError` says. A CI run that its OIDC trust policy doesn't cover counts as having no credentials too, including one whose policy stopped matching, since hog can't tell it from a run the policy leaves out, such as a pull request. A build with a personal API key, in its environment or in the file `HOG_DOTENV_FILE` names, still follows `failOnError` when hog stops for a person, because the key needs fixing. The skip prints a warning rather than an error. Maps that were neither uploaded nor deleted now stop the build in the rollup plugin and Nuxt too, Nuxt also deletes server maps that weren't uploaded, and the webpack plugin deletes a map that `output.sourceMapFilename` put in another folder.
  (2026-12-10)

## 2.2.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

## 2.1.0

### Minor Changes

- [#5960](https://github.com/PostHog/posthog-js/pull/5960) [`24021c1`](https://github.com/PostHog/posthog-js/commit/24021c121ae0b62220e4684b08195bf1b093a1e2) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - The sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli.

  In GitHub Actions, GitLab.com and Depot CI you no longer need a personal API key: run `hog ci setup` once in your repository, remove `personalApiKey`, and uploads use the job's OIDC token.

  If you set posthog-cli environment variables, rename them to their `HOG_` names. The old names still work for now, with a warning. A `cliBinaryPath` that points at posthog-cli is ignored, also with a warning, and hog runs instead. hog comes from an optional dependency, so don't install with `--omit=optional`. The [migration guide](https://posthog.com/docs/cli/migrating) has the details. (2026-12-01)

## 2.0.1

### Patch Changes

- [#5202](https://github.com/PostHog/posthog-js/pull/5202) [`7199f24`](https://github.com/PostHog/posthog-js/commit/7199f24296f458af1094fdf8a432ad108685fa28) Thanks [@hpouillot](https://github.com/hpouillot)! - Support immutable Next.js 16 Turbopack sourcemaps without rewriting build assets, and require a compatible posthog-js runtime for native debug and release IDs.
  (2026-10-09)

## 2.0.0

### Major Changes

- [#4705](https://github.com/PostHog/posthog-js/pull/4705) [`dd5888a`](https://github.com/PostHog/posthog-js/commit/dd5888a875f95ba7b1edaec98b1a8ff1b83f51f2) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Change the default `sourcemaps.releaseMode` to `event`: set `sourcemaps.releaseMode: 'symbol-set'`, or `POSTHOG_RELEASE_MODE=symbol-set`, to keep binding uploaded symbol sets to a release. The `@posthog/plugin-utils` bump is major, so an installed plugin keeps the old default until the plugin itself is upgraded.

  `event` mode requires a posthog-cli with `release resolve` and `--release-mode`, and `posthog-js` 1.409.0, `posthog-node` 5.47.0, or `@posthog/core` 1.46.0 at runtime. An older CLI fails a rollup build and skips the upload on webpack and Next.js. An older SDK reports no release on exceptions. (2026-09-02)

## 1.2.0

### Minor Changes

- [#4541](https://github.com/PostHog/posthog-js/pull/4541) [`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Add experimental `sourcemaps.releaseMode: 'event'` to the rollup plugin. In event mode the plugin resolves the release with `posthog-cli release resolve` and injects its id into every chunk, so exceptions report their release directly instead of it being bound to the uploaded symbol sets, and chunk ids are derived from chunk content so a rebuild of unchanged code reuses the symbol set already uploaded. The option defaults to the `POSTHOG_RELEASE_MODE` environment variable and then to `symbol-set`, which behaves exactly as before. Event mode needs a posthog-cli with the `release resolve` command.
  (2026-08-19)

## 1.1.3

### Patch Changes

- [#4512](https://github.com/PostHog/posthog-js/pull/4512) [`1030636`](https://github.com/PostHog/posthog-js/commit/10306368b32ae7b016d993cf14ffc474fad240e9) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Inject chunk ids (a fresh random id per build) into chunks in-memory during `renderChunk` instead of letting posthog-cli rewrite the emitted files on disk in `writeBundle`. The written bundle already contains the chunk-id snippet, so Subresource Integrity plugins (e.g. vite-plugin-sri3, which hashes chunks in `generateBundle`) now compute hashes over the final content and the browser no longer blocks the scripts. `writeBundle` runs the non-mutating `sourcemap upload` instead of `sourcemap process`, and with `deleteAfterUpload` the plugin deletes the `.map` files itself rather than passing `--delete-after` (which also rewrites the `.js` files).
  (2026-08-13)

## 1.1.2

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)

## 1.1.1

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)

## 1.1.0

### Minor Changes

- [#3418](https://github.com/PostHog/posthog-js/pull/3418) [`04d276c`](https://github.com/PostHog/posthog-js/commit/04d276c340d97ee557d62d5df3ad1335fefda652) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `build` to sourcemaps config, forwarded to posthog-cli as `--build`. Lets consumers of the bundler plugins (webpack, rollup, nextjs-config, nuxt) attach a build number as release metadata. Requires posthog-cli >= 0.7.8.
  (2026-04-19)

## 1.0.1

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
