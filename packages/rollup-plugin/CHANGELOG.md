# @posthog/rollup-plugin

## 2.0.1

### Patch Changes

- [#6290](https://github.com/PostHog/posthog-js/pull/6290) [`82f9a48`](https://github.com/PostHog/posthog-js/commit/82f9a48f7c4b6540647933617d4b91596a1aba5a) Thanks [@kkschauhan](https://github.com/kkschauhan)! - Remove Vite worker source maps when `deleteAfterUpload` is enabled.
  (2026-12-21)

## 2.0.0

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

### Patch Changes

- Updated dependencies [[`8ef0b78`](https://github.com/PostHog/posthog-js/commit/8ef0b783b26e36cbfb5aa816b71636bb09035389), [`2c32820`](https://github.com/PostHog/posthog-js/commit/2c328206873c24e9c4e30479cd04a94cc9493585)]:
  - @posthog/plugin-utils@3.0.0

## 1.8.1

### Patch Changes

- [#6121](https://github.com/PostHog/posthog-js/pull/6121) [`9c1a810`](https://github.com/PostHog/posthog-js/commit/9c1a810df00b18351753a095708cc3c3137b51dd) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - A build no longer fails when it gives hog no credentials, such as before `hog auth login` or in a pull-request build without the key: it skips the source map upload, deletes the maps when `deleteAfterUpload` is on, and keeps building whatever `failOnError` says. A CI run that its OIDC trust policy doesn't cover counts as having no credentials too, including one whose policy stopped matching, since hog can't tell it from a run the policy leaves out, such as a pull request. A build with a personal API key, in its environment or in the file `HOG_DOTENV_FILE` names, still follows `failOnError` when hog stops for a person, because the key needs fixing. The skip prints a warning rather than an error. Maps that were neither uploaded nor deleted now stop the build in the rollup plugin and Nuxt too, Nuxt also deletes server maps that weren't uploaded, and the webpack plugin deletes a map that `output.sourceMapFilename` put in another folder.
  (2026-12-10)
- Updated dependencies [[`9c1a810`](https://github.com/PostHog/posthog-js/commit/9c1a810df00b18351753a095708cc3c3137b51dd)]:
  - @posthog/plugin-utils@2.2.1

## 1.8.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - @posthog/plugin-utils@2.2.0

## 1.7.0

### Minor Changes

- [#5960](https://github.com/PostHog/posthog-js/pull/5960) [`24021c1`](https://github.com/PostHog/posthog-js/commit/24021c121ae0b62220e4684b08195bf1b093a1e2) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - The sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli.

  In GitHub Actions, GitLab.com and Depot CI you no longer need a personal API key: run `hog ci setup` once in your repository, remove `personalApiKey`, and uploads use the job's OIDC token.

  If you set posthog-cli environment variables, rename them to their `HOG_` names. The old names still work for now, with a warning. A `cliBinaryPath` that points at posthog-cli is ignored, also with a warning, and hog runs instead. hog comes from an optional dependency, so don't install with `--omit=optional`. The [migration guide](https://posthog.com/docs/cli/migrating) has the details. (2026-12-01)

### Patch Changes

- Updated dependencies [[`24021c1`](https://github.com/PostHog/posthog-js/commit/24021c121ae0b62220e4684b08195bf1b093a1e2)]:
  - @posthog/plugin-utils@2.1.0

## 1.6.4

### Patch Changes

- [#5664](https://github.com/PostHog/posthog-js/pull/5664) [`a7485da`](https://github.com/PostHog/posthog-js/commit/a7485da691c5eaaa1e318c04b781a1394a0835f1) Thanks [@ioannisj](https://github.com/ioannisj)! - Bump `@posthog/cli` to 0.19.1 so builds outside a git checkout that set only a release version upload source maps with a warning instead of failing with "Release fields are incomplete".
  (2026-11-11)

## 1.6.3

### Patch Changes

- [#5571](https://github.com/PostHog/posthog-js/pull/5571) [`2eccf01`](https://github.com/PostHog/posthog-js/commit/2eccf019896b2938ca2b98243859a8fd26217451) Thanks [@marandaneto](https://github.com/marandaneto)! - Keep event-mode chunk IDs stable when unrelated lazy chunks are added in Rollup and Vite builds.
  (2026-11-06)

## 1.6.2

### Patch Changes

- [#5351](https://github.com/PostHog/posthog-js/pull/5351) [`4182940`](https://github.com/PostHog/posthog-js/commit/4182940bf5f715bef16a0740cc9d08354040bdd8) Thanks [@hpouillot](https://github.com/hpouillot)! - Require PostHog CLI 0.18.11 or newer within the 0.18 release line.
  (2026-10-21)

## 1.6.1

### Patch Changes

- [#5095](https://github.com/PostHog/posthog-js/pull/5095) [`4e0f232`](https://github.com/PostHog/posthog-js/commit/4e0f23235d805d3de3c31039628b7ba2ddd06c47) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Keep the release snippet byte-exact under Vite 8 minification, so posthog-cli recognizes it and stops re-uploading unchanged chunks on every release.
  (2026-09-25)

## 1.6.0

### Minor Changes

- [#4705](https://github.com/PostHog/posthog-js/pull/4705) [`dd5888a`](https://github.com/PostHog/posthog-js/commit/dd5888a875f95ba7b1edaec98b1a8ff1b83f51f2) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Change the default `sourcemaps.releaseMode` to `event`: set `sourcemaps.releaseMode: 'symbol-set'`, or `POSTHOG_RELEASE_MODE=symbol-set`, to keep binding uploaded symbol sets to a release. The `@posthog/plugin-utils` bump is major, so an installed plugin keeps the old default until the plugin itself is upgraded.

  `event` mode requires a posthog-cli with `release resolve` and `--release-mode`, and `posthog-js` 1.409.0, `posthog-node` 5.47.0, or `@posthog/core` 1.46.0 at runtime. An older CLI fails a rollup build and skips the upload on webpack and Next.js. An older SDK reports no release on exceptions. (2026-09-02)

### Patch Changes

- [#4737](https://github.com/PostHog/posthog-js/pull/4737) [`c589ab8`](https://github.com/PostHog/posthog-js/commit/c589ab8f5f06df627bbd0e1899aebd17839be310) Thanks [@cat-ph](https://github.com/cat-ph)! - Bump `@posthog/cli` to `~0.16.2`, which fixes a race in `sourcemap process`: inject and upload used to walk the directory roots separately, so a bundler still writing into the output directory mid-run (e.g. Turbopack's background filesystem-cache flush on Next.js 16.3+) could hand upload a chunk inject never stamped and abort the build with "Chunk ID not found". The CLI now uploads exactly the pairs it injected, and `--delete-after` cleanup skips files that vanished or changed after upload instead of failing the build.
  (2026-09-02)
- Updated dependencies [[`dd5888a`](https://github.com/PostHog/posthog-js/commit/dd5888a875f95ba7b1edaec98b1a8ff1b83f51f2)]:
  - @posthog/plugin-utils@2.0.0

## 1.5.1

### Patch Changes

- [#4563](https://github.com/PostHog/posthog-js/pull/4563) [`530d88b`](https://github.com/PostHog/posthog-js/commit/530d88b8821acecd2dcf6d43e5fd07a2275348ee) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Bump `@posthog/cli` to `~0.14.1`, which makes `sourcemap inject --release-mode=event` adopt a bundler-emitted ECMA-426 debug id as the chunk id instead of deriving its own, so the ids webpack stamps into each chunk are the ones the CLI uploads against.
  (2026-08-24)

- [#4601](https://github.com/PostHog/posthog-js/pull/4601) [`a54efda`](https://github.com/PostHog/posthog-js/commit/a54efda6ab09d1e6293d9857a731e8cb36620e9b) Thanks [@marandaneto](https://github.com/marandaneto)! - Restore chunk ID comments after Vite 8 output minification so client source maps are uploaded.
  (2026-08-24)

## 1.5.0

### Minor Changes

- [#4541](https://github.com/PostHog/posthog-js/pull/4541) [`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Add experimental `sourcemaps.releaseMode: 'event'` to the rollup plugin. In event mode the plugin resolves the release with `posthog-cli release resolve` and injects its id into every chunk, so exceptions report their release directly instead of it being bound to the uploaded symbol sets, and chunk ids are derived from chunk content so a rebuild of unchanged code reuses the symbol set already uploaded. The option defaults to the `POSTHOG_RELEASE_MODE` environment variable and then to `symbol-set`, which behaves exactly as before. Event mode needs a posthog-cli with the `release resolve` command.
  (2026-08-19)

### Patch Changes

- [#4541](https://github.com/PostHog/posthog-js/pull/4541) [`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Bump `@posthog/cli` to `~0.13.0`, which ships the `release resolve` command the rollup plugin's event release mode spawns.
  (2026-08-19)
- Updated dependencies [[`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c)]:
  - @posthog/plugin-utils@1.2.0

## 1.4.9

### Patch Changes

- [#4512](https://github.com/PostHog/posthog-js/pull/4512) [`1030636`](https://github.com/PostHog/posthog-js/commit/10306368b32ae7b016d993cf14ffc474fad240e9) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Inject chunk ids (a fresh random id per build) into chunks in-memory during `renderChunk` instead of letting posthog-cli rewrite the emitted files on disk in `writeBundle`. The written bundle already contains the chunk-id snippet, so Subresource Integrity plugins (e.g. vite-plugin-sri3, which hashes chunks in `generateBundle`) now compute hashes over the final content and the browser no longer blocks the scripts. `writeBundle` runs the non-mutating `sourcemap upload` instead of `sourcemap process`, and with `deleteAfterUpload` the plugin deletes the `.map` files itself rather than passing `--delete-after` (which also rewrites the `.js` files).
  (2026-08-13)
- Updated dependencies [[`1030636`](https://github.com/PostHog/posthog-js/commit/10306368b32ae7b016d993cf14ffc474fad240e9)]:
  - @posthog/plugin-utils@1.1.3

## 1.4.8

### Patch Changes

- [#4516](https://github.com/PostHog/posthog-js/pull/4516) [`1c5bf6f`](https://github.com/PostHog/posthog-js/commit/1c5bf6fecb1edf49b0cb813d7ee63f2b47ba063e) Thanks [@marandaneto](https://github.com/marandaneto)! - Bump `@posthog/cli` to `~0.11.1`.
  (2026-08-13)

## 1.4.7

### Patch Changes

- [#3821](https://github.com/PostHog/posthog-js/pull/3821) [`2883857`](https://github.com/PostHog/posthog-js/commit/2883857f05c06649be89301981b22c66e1384230) Thanks [@pesoszpesosz](https://github.com/pesoszpesosz)! - Add missing MIT license metadata to the published plugin package manifests.
  (2026-06-15)

## 1.4.6

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad)]:
  - @posthog/plugin-utils@1.1.2

## 1.4.5

### Patch Changes

- [#3775](https://github.com/PostHog/posthog-js/pull/3775) [`018001c`](https://github.com/PostHog/posthog-js/commit/018001cb2e1417aae9a38bdc9338afce2e0d2c25) Thanks [@hpouillot](https://github.com/hpouillot)! - upgrade @posthog/cli version
  (2026-06-09)

## 1.4.4

### Patch Changes

- [#3661](https://github.com/PostHog/posthog-js/pull/3661) [`f12ee73`](https://github.com/PostHog/posthog-js/commit/f12ee73362545c2fe946a566d76bb14b7d5aa746) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Bump `@posthog/cli` to `~0.7.13`, which drops several unused runtime dependencies (`axios`, `axios-proxy-builder`, `console.table`, `rimraf`).
  (2026-05-22)

## 1.4.3

### Patch Changes

- [#3519](https://github.com/PostHog/posthog-js/pull/3519) [`fbeb006`](https://github.com/PostHog/posthog-js/commit/fbeb0061ab9a15eea4fdf077b0eaa5b68af8092b) Thanks [@cat-ph](https://github.com/cat-ph)! - Set Vite build sourcemap config before transform plugins run so uploaded source maps include original sources. The plugin also no longer overrides the `sourcemap` setting when `sourcemaps.enabled` is `false`.
  (2026-05-04)

## 1.4.2

### Patch Changes

- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/plugin-utils@1.1.1

## 1.4.1

### Patch Changes

- Updated dependencies [[`04d276c`](https://github.com/PostHog/posthog-js/commit/04d276c340d97ee557d62d5df3ad1335fefda652)]:
  - @posthog/plugin-utils@1.1.0

## 1.4.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

## 1.3.5

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371)]:
  - @posthog/plugin-utils@1.0.1

## 1.3.4

### Patch Changes

- Updated dependencies [[`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - @posthog/core@1.24.4

## 1.3.3

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3

## 1.3.2

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40)]:
  - @posthog/core@1.24.2

## 1.3.1

### Patch Changes

- [#3265](https://github.com/PostHog/posthog-js/pull/3265) [`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39) Thanks [@hpouillot](https://github.com/hpouillot)! - fix sourcemap upload with stdin, clean config
  (2026-03-20)
- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1

## 1.3.0

### Minor Changes

- [#3246](https://github.com/PostHog/posthog-js/pull/3246) [`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f) Thanks [@hpouillot](https://github.com/hpouillot)! - pipe chunk file path to stdin
  (2026-03-18)

### Patch Changes

- Updated dependencies [[`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - @posthog/core@1.24.0

## 1.2.16

### Patch Changes

- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4

## 1.2.15

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3

## 1.2.14

### Patch Changes

- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347)]:
  - @posthog/core@1.23.2

## 1.2.13

### Patch Changes

- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971)]:
  - @posthog/core@1.23.1

## 1.2.12

### Patch Changes

- Updated dependencies [[`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - @posthog/core@1.23.0

## 1.2.11

### Patch Changes

- [#3076](https://github.com/PostHog/posthog-js/pull/3076) [`91234bb`](https://github.com/PostHog/posthog-js/commit/91234bb015ff18b1a95f08448053e7b75730ed81) Thanks [@hpouillot](https://github.com/hpouillot)! - rename sourcemaps config variables with `releaseName`, `releaseVersion`, `projectId`
  (2026-02-12)

## 1.2.10

### Patch Changes

- Updated dependencies [[`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e)]:
  - @posthog/core@1.22.0

## 1.2.9

### Patch Changes

- Updated dependencies [[`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d)]:
  - @posthog/core@1.21.0

## 1.2.8

### Patch Changes

- Updated dependencies [[`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51)]:
  - @posthog/core@1.20.2

## 1.2.7

### Patch Changes

- Updated dependencies [[`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556)]:
  - @posthog/core@1.20.1

## 1.2.6

### Patch Changes

- Updated dependencies [[`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e)]:
  - @posthog/core@1.20.0

## 1.2.5

### Patch Changes

- Updated dependencies [[`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b)]:
  - @posthog/core@1.19.0

## 1.2.4

### Patch Changes

- Updated dependencies [[`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a)]:
  - @posthog/core@1.18.0

## 1.2.3

### Patch Changes

- Updated dependencies [[`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca)]:
  - @posthog/core@1.17.0

## 1.2.2

### Patch Changes

- Updated dependencies [[`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64)]:
  - @posthog/core@1.16.0

## 1.2.1

### Patch Changes

- Updated dependencies [[`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008)]:
  - @posthog/core@1.15.0

## 1.2.0

### Minor Changes

- [#2979](https://github.com/PostHog/posthog-js/pull/2979) [`a1cf608`](https://github.com/PostHog/posthog-js/commit/a1cf608bb3ffc1efa199d5e1557291f4af4eb957) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - handle no files case and non js maps
  (2026-01-27)

### Patch Changes

- Updated dependencies [[`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50)]:
  - @posthog/core@1.14.1

## 1.1.14

### Patch Changes

- Updated dependencies [[`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522)]:
  - @posthog/core@1.14.0

## 1.1.13

### Patch Changes

- [#2943](https://github.com/PostHog/posthog-js/pull/2943) [`4200bf5`](https://github.com/PostHog/posthog-js/commit/4200bf5953c51b9672dad5d6771f21e8f9f838fb) Thanks [@hpouillot](https://github.com/hpouillot)! - fix plugin execution order and source cache
  (2026-01-21)

## 1.1.12

### Patch Changes

- [#2937](https://github.com/PostHog/posthog-js/pull/2937) [`b3b770b`](https://github.com/PostHog/posthog-js/commit/b3b770bc2671e790581511bd88573f1436ea6962) Thanks [@hpouillot](https://github.com/hpouillot)! - fix browser warnings by generating hidden sourcemaps
  (2026-01-21)

## 1.1.11

### Patch Changes

- Updated dependencies [[`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705)]:
  - @posthog/core@1.13.0

## 1.1.10

### Patch Changes

- Updated dependencies [[`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054), [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4)]:
  - @posthog/core@1.12.0

## 1.1.9

### Patch Changes

- Updated dependencies [[`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11)]:
  - @posthog/core@1.11.0

## 1.1.8

### Patch Changes

- Updated dependencies [[`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2)]:
  - @posthog/core@1.10.0

## 1.1.7

### Patch Changes

- Updated dependencies [[`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026), [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514)]:
  - @posthog/core@1.9.1

## 1.1.6

### Patch Changes

- [#2804](https://github.com/PostHog/posthog-js/pull/2804) [`5c2cea5`](https://github.com/PostHog/posthog-js/commit/5c2cea5afea46527120d6cf6ff37956ffb98ebef) Thanks [@hpouillot](https://github.com/hpouillot)! - add batchSize option for sourcemap upload control
  (2025-12-22)
- Updated dependencies [[`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e)]:
  - @posthog/core@1.9.0

## 1.1.5

### Patch Changes

- Updated dependencies [[`6b0aabf`](https://github.com/PostHog/posthog-js/commit/6b0aabff893e44d1710b7d122a68bf023f4e0bd5)]:
  - @posthog/core@1.8.1

## 1.1.4

### Patch Changes

- Updated dependencies [[`2603a8d`](https://github.com/PostHog/posthog-js/commit/2603a8d6e1021cd8f84e8b61be77ce268435ebde)]:
  - @posthog/core@1.8.0

## 1.1.3

### Patch Changes

- [#2741](https://github.com/PostHog/posthog-js/pull/2741) [`5c14781`](https://github.com/PostHog/posthog-js/commit/5c14781dc0b791e3fbdc3d9507dc52ccf1eb9ca4) Thanks [@hpouillot](https://github.com/hpouillot)! - fix sourcemap upload with complex file path
  (2025-12-13)

## 1.1.2

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

- Updated dependencies [[`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4)]:
  - @posthog/core@1.7.1

## 1.1.1

### Patch Changes

- Updated dependencies [[`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0)]:
  - @posthog/core@1.7.0

## 1.1.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

### Patch Changes

- Updated dependencies [[`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86)]:
  - @posthog/core@1.6.0

## 1.0.2

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)
- Updated dependencies [[`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe)]:
  - @posthog/core@1.5.6

## 1.0.1

### Patch Changes

- Updated dependencies [[`83f5d07`](https://github.com/PostHog/posthog-js/commit/83f5d07e4ae8c2ae5c6926858b6095ebbfaf319f)]:
  - @posthog/core@1.5.5

## 1.0.0

### Major Changes

- [#2587](https://github.com/PostHog/posthog-js/pull/2587) [`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288) Thanks [@hpouillot](https://github.com/hpouillot)! - first version
  (2025-11-20)

### Patch Changes

- Updated dependencies [[`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288)]:
  - @posthog/core@1.5.4
