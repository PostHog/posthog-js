# @posthog/nuxt

## 3.1.0

### Minor Changes

- [#6073](https://github.com/PostHog/posthog-js/pull/6073) [`7348378`](https://github.com/PostHog/posthog-js/commit/73483786f3ddd8d4ba3c509746b1b7735d270ac6) Thanks [@marandaneto](https://github.com/marandaneto)! - Add `clientLoading: 'lazy'` to load posthog-js in a separate chunk after hydration instead of in the entry chunk. Until it loads, `usePostHog()` returns `undefined`, and autocapture, session recording and Vue error capture haven't started. Feature flag composables now also update when called in a Pinia store or another effect scope outside a component.
  (2026-12-17)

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

### Patch Changes

- Updated dependencies [[`8ef0b78`](https://github.com/PostHog/posthog-js/commit/8ef0b783b26e36cbfb5aa816b71636bb09035389), [`2c32820`](https://github.com/PostHog/posthog-js/commit/2c328206873c24e9c4e30479cd04a94cc9493585), [`8fc0ac7`](https://github.com/PostHog/posthog-js/commit/8fc0ac79e9013f2b2e65e3009b0986e4c5075d5d)]:
  - @posthog/plugin-utils@3.0.0
  - posthog-js@1.466.1

## 2.0.1

### Patch Changes

- [#6121](https://github.com/PostHog/posthog-js/pull/6121) [`9c1a810`](https://github.com/PostHog/posthog-js/commit/9c1a810df00b18351753a095708cc3c3137b51dd) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - A build no longer fails when it gives hog no credentials, such as before `hog auth login` or in a pull-request build without the key: it skips the source map upload, deletes the maps when `deleteAfterUpload` is on, and keeps building whatever `failOnError` says. A CI run that its OIDC trust policy doesn't cover counts as having no credentials too, including one whose policy stopped matching, since hog can't tell it from a run the policy leaves out, such as a pull request. A build with a personal API key, in its environment or in the file `HOG_DOTENV_FILE` names, still follows `failOnError` when hog stops for a person, because the key needs fixing. The skip prints a warning rather than an error. Maps that were neither uploaded nor deleted now stop the build in the rollup plugin and Nuxt too, Nuxt also deletes server maps that weren't uploaded, and the webpack plugin deletes a map that `output.sourceMapFilename` put in another folder.
  (2026-12-10)
- Updated dependencies [[`9c1a810`](https://github.com/PostHog/posthog-js/commit/9c1a810df00b18351753a095708cc3c3137b51dd), [`66a4ed5`](https://github.com/PostHog/posthog-js/commit/66a4ed50f3c652eccf536d303658907f6dbdc894)]:
  - @posthog/plugin-utils@2.2.1
  - posthog-js@1.458.6

## 2.0.0

### Major Changes

- [#6071](https://github.com/PostHog/posthog-js/pull/6071) [`211b144`](https://github.com/PostHog/posthog-js/commit/211b144a69d87dfbfb1c63959bcc597db6f24274) Thanks [@marandaneto](https://github.com/marandaneto)! - `@posthog/nuxt` and `@posthog/convex` now depend on posthog-node 6, which sends events through PostHog's v1 capture API. If you set the host (Nuxt `host`, Convex `POSTHOG_HOST`) to your own reverse proxy, the proxy must forward `/i/v1/analytics/events` and pass the `Authorization` header through before you upgrade. A proxy that only forwards `/batch/` drops every event without an error. Forward only the PostHog project token in `Authorization`, and strip any other value, such as session tokens your app adds to its own requests. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.

  `@posthog/nuxt` removes the deprecated `sourcemaps.envId`, `sourcemaps.version` and `sourcemaps.project` options. Use `projectId`, `releaseVersion` and `releaseName` instead. A build that still sets one of them fails before uploading anything.

  `@posthog/nuxt` exception autocapture reads `disableCaptureUrlHashes` (and still the deprecated `disable_capture_url_hashes`), and sends the `process_person_profile: false` event option so a registered option cannot turn on person processing. `@posthog/convex` keeps posthog-node 5's rules for event properties: it always labels its events `posthog-convex`, keeps GeoIP off unless the call passes `disableGeoip: false`, and lets explicit `groups` replace a `$groups` property. Its `identify` action now calls posthog-node's `identifyImmediate()`. Read the posthog-node 6.0.0 migration guide before you upgrade `@posthog/convex` too: PostHog now drops an event whose distinct ID or event name is over 200 UTF-8 bytes, where posthog-node 5 shortened the distinct ID and kept the event. Following posthog-node 6, `captureException` ignores exception properties the SDK owns, such as `$exception_list` and `$exception_level`, in `additionalProperties` or a `beforeSend` result. To keep sensitive details out of PostHog, remove them from the error before passing it to `captureException`.

  `@posthog/openfeature-node-provider` accepts `posthog-node` `^5.21.2 || ^6.0.0` as a peer dependency, so it no longer allows a future posthog-node 7. (2026-12-08)

## 1.11.1

### Patch Changes

- [#6095](https://github.com/PostHog/posthog-js/pull/6095) [`2b7f947`](https://github.com/PostHog/posthog-js/commit/2b7f947a8e29c7fd3c69b72c81d5796ade33ce10) Thanks [@ioannisj](https://github.com/ioannisj)! - Fail `nuxt dev` and `nuxt build` when `clientConfig` or `serverConfig` contains a function such as `before_send`, a class instance, or a `RegExp`, which Nuxt dropped or changed without an error
  (2026-12-07)
- Updated dependencies [[`0fef219`](https://github.com/PostHog/posthog-js/commit/0fef219ffb984a765a09bbc283a33ac8ef5bc7ba), [`a3af580`](https://github.com/PostHog/posthog-js/commit/a3af58016af82b23acf4272507a11ae9f1119faa)]:
  - posthog-js@1.457.14
  - posthog-node@6.8.2

## 1.11.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0
  - @posthog/plugin-utils@2.2.0

## 1.10.0

### Minor Changes

- [#5960](https://github.com/PostHog/posthog-js/pull/5960) [`24021c1`](https://github.com/PostHog/posthog-js/commit/24021c121ae0b62220e4684b08195bf1b093a1e2) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - The sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli.

  In GitHub Actions, GitLab.com and Depot CI you no longer need a personal API key: run `hog ci setup` once in your repository, remove `personalApiKey`, and uploads use the job's OIDC token.

  If you set posthog-cli environment variables, rename them to their `HOG_` names. The old names still work for now, with a warning. A `cliBinaryPath` that points at posthog-cli is ignored, also with a warning, and hog runs instead. hog comes from an optional dependency, so don't install with `--omit=optional`. The [migration guide](https://posthog.com/docs/cli/migrating) has the details. (2026-12-01)

### Patch Changes

- Updated dependencies [[`69ff0d0`](https://github.com/PostHog/posthog-js/commit/69ff0d0d639aac30a0cc941650f73244e88134af), [`24021c1`](https://github.com/PostHog/posthog-js/commit/24021c121ae0b62220e4684b08195bf1b093a1e2), [`69ff0d0`](https://github.com/PostHog/posthog-js/commit/69ff0d0d639aac30a0cc941650f73244e88134af)]:
  - posthog-js@1.456.5
  - @posthog/plugin-utils@2.1.0
  - @posthog/core@1.69.9

## 1.9.2

### Patch Changes

- [#5407](https://github.com/PostHog/posthog-js/pull/5407) [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff) Thanks [@eli-r-ph](https://github.com/eli-r-ph)! - Require posthog-node 5.58.0 or later, the first version with the span-context helpers they use.
  (2026-11-17)
- Updated dependencies [[`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff), [`6405dfd`](https://github.com/PostHog/posthog-js/commit/6405dfda3d32c452fd0b1497fa19383c0d64a1ff)]:
  - @posthog/core@1.69.0
  - posthog-node@6.0.0

## 1.9.1

### Patch Changes

- [#5664](https://github.com/PostHog/posthog-js/pull/5664) [`a7485da`](https://github.com/PostHog/posthog-js/commit/a7485da691c5eaaa1e318c04b781a1394a0835f1) Thanks [@ioannisj](https://github.com/ioannisj)! - Bump `@posthog/cli` to 0.19.1 so builds outside a git checkout that set only a release version upload source maps with a warning instead of failing with "Release fields are incomplete".
  (2026-11-11)

## 1.9.0

### Minor Changes

- [#5315](https://github.com/PostHog/posthog-js/pull/5315) [`e4df2d5`](https://github.com/PostHog/posthog-js/commit/e4df2d57bb242c2d5c107f4f8b0a9edc8557a749) Thanks [@pauldambra](https://github.com/pauldambra)! - Add optional server request context and access to the existing server client for OpenTelemetry span enrichment.
  (2026-10-28)

### Patch Changes

- Updated dependencies [[`096131d`](https://github.com/PostHog/posthog-js/commit/096131dc7cf6115217996ff8fccace5598ed1e31), [`34833f2`](https://github.com/PostHog/posthog-js/commit/34833f2df9a6252a6dd03bcc19ca6af755a23953)]:
  - posthog-node@5.58.0
  - posthog-js@1.441.2

## 1.8.0

### Minor Changes

- [#5398](https://github.com/PostHog/posthog-js/pull/5398) [`88f8655`](https://github.com/PostHog/posthog-js/commit/88f8655708ccbb1c3d474f3f579c644524c5d190) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Fail webpack, Next.js webpack, and Nuxt builds when PostHog cannot process or upload source maps; set `sourcemaps.failOnError: false` to log the error and continue the build instead.
  (2026-10-23)

## 1.7.93

### Patch Changes

- [#5391](https://github.com/PostHog/posthog-js/pull/5391) [`9166d01`](https://github.com/PostHog/posthog-js/commit/9166d01c0f85d731076ae9a6595d8c158512e3b4) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Delete public source maps when processing or uploading them fails while `sourcemaps.deleteAfterUpload` is enabled (the default), so they no longer ship in the build output; set `deleteAfterUpload: false` to keep them and retry the upload at the end of the build.
  (2026-10-23)

## 1.7.92

### Patch Changes

- [#5351](https://github.com/PostHog/posthog-js/pull/5351) [`4182940`](https://github.com/PostHog/posthog-js/commit/4182940bf5f715bef16a0740cc9d08354040bdd8) Thanks [@hpouillot](https://github.com/hpouillot)! - Require PostHog CLI 0.18.11 or newer within the 0.18 release line.
  (2026-10-21)

## 1.7.91

### Patch Changes

- [#4985](https://github.com/PostHog/posthog-js/pull/4985) [`d14b608`](https://github.com/PostHog/posthog-js/commit/d14b608e1260092b6abaf845ebf81f99f8553c22) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix Nuxt runtime plugin type declarations.
  (2026-09-16)
- Updated dependencies [[`ec4062b`](https://github.com/PostHog/posthog-js/commit/ec4062bf42667a86f9daf84e744e253471a98a96)]:
  - posthog-js@1.433.6

## 1.7.90

### Patch Changes

- [#4942](https://github.com/PostHog/posthog-js/pull/4942) [`38e3453`](https://github.com/PostHog/posthog-js/commit/38e34539585f9454e62d8252328e07d91fcb4939) Thanks [@marandaneto](https://github.com/marandaneto)! - Strip queries from Nuxt server exception paths and honor serverConfig.disable_capture_url_hashes for fragments.
  (2026-09-14)
- Updated dependencies [[`a5d094f`](https://github.com/PostHog/posthog-js/commit/a5d094f44f722935b539c346a92ae98a797e8762)]:
  - posthog-js@1.431.7

## 1.7.89

### Patch Changes

- [#4779](https://github.com/PostHog/posthog-js/pull/4779) [`41d37a5`](https://github.com/PostHog/posthog-js/commit/41d37a5487efd1c8dcaf53cc40e2fab2e5af294f) Thanks [@posthog](https://github.com/apps/posthog)! - Inject the Nitro server chunks before upload, upload only injected directories, upload the public source maps in one step regardless of the deletion mode, and pass the configured release to every source map command.
  (2026-09-07)
- Updated dependencies [[`3a5b322`](https://github.com/PostHog/posthog-js/commit/3a5b32229a135af56d43a17350a222784d94c88d)]:
  - @posthog/core@1.51.0
  - posthog-js@1.428.0

## 1.7.88

### Patch Changes

- [#4785](https://github.com/PostHog/posthog-js/pull/4785) [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829) Thanks [@marandaneto](https://github.com/marandaneto)! - Clarify feature flag return-value terminology across SDK APIs. A `false` value is a conclusive off evaluation, while `undefined` means no evaluation is available. Remote evaluation omits globally inactive flags, whereas backend local evaluation can resolve cached inactive definitions to `false`.
  (2026-09-07)
- Updated dependencies [[`c207020`](https://github.com/PostHog/posthog-js/commit/c20702023ed05de61799e4d186b7dd1d040ce251), [`74ca945`](https://github.com/PostHog/posthog-js/commit/74ca9458a166b0a5a9f707e74b1a2e6e2852c829), [`fd4ece8`](https://github.com/PostHog/posthog-js/commit/fd4ece8db1aa313f09724a747e4d450ecdc77da2), [`d73455e`](https://github.com/PostHog/posthog-js/commit/d73455e470822483abbf0e0a20bb3c8fa1bc6e2e), [`95b159a`](https://github.com/PostHog/posthog-js/commit/95b159a6491c29de87ca0aaf5ea40c787cf0518d), [`24f1937`](https://github.com/PostHog/posthog-js/commit/24f193719a7d87a2b66591c3ab903031bbea62a6), [`5e74132`](https://github.com/PostHog/posthog-js/commit/5e74132a76a32d5df9c6706dddf1597c748061d2), [`21dcebd`](https://github.com/PostHog/posthog-js/commit/21dcebd3361a2fe24b022601b8131ae85a3f077d)]:
  - posthog-js@1.427.3
  - posthog-node@5.51.7
  - @posthog/core@1.50.6

## 1.7.87

### Patch Changes

- [#4737](https://github.com/PostHog/posthog-js/pull/4737) [`c589ab8`](https://github.com/PostHog/posthog-js/commit/c589ab8f5f06df627bbd0e1899aebd17839be310) Thanks [@cat-ph](https://github.com/cat-ph)! - Bump `@posthog/cli` to `~0.16.2`, which fixes a race in `sourcemap process`: inject and upload used to walk the directory roots separately, so a bundler still writing into the output directory mid-run (e.g. Turbopack's background filesystem-cache flush on Next.js 16.3+) could hand upload a chunk inject never stamped and abort the build with "Chunk ID not found". The CLI now uploads exactly the pairs it injected, and `--delete-after` cleanup skips files that vanished or changed after upload instead of failing the build.
  (2026-09-02)
- Updated dependencies [[`dd5888a`](https://github.com/PostHog/posthog-js/commit/dd5888a875f95ba7b1edaec98b1a8ff1b83f51f2), [`9b4008a`](https://github.com/PostHog/posthog-js/commit/9b4008a03ef12e3150d906ca638f24403bc67a41), [`77797c9`](https://github.com/PostHog/posthog-js/commit/77797c9e983f053ee362e98ee880e79b17512ac9)]:
  - @posthog/plugin-utils@2.0.0
  - posthog-js@1.425.1

## 1.7.86

### Patch Changes

- [#4563](https://github.com/PostHog/posthog-js/pull/4563) [`530d88b`](https://github.com/PostHog/posthog-js/commit/530d88b8821acecd2dcf6d43e5fd07a2275348ee) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Bump `@posthog/cli` to `~0.14.1`, which makes `sourcemap inject --release-mode=event` adopt a bundler-emitted ECMA-426 debug id as the chunk id instead of deriving its own, so the ids webpack stamps into each chunk are the ones the CLI uploads against.
  (2026-08-24)
- Updated dependencies [[`ca030a6`](https://github.com/PostHog/posthog-js/commit/ca030a66bacd0f084845838e19c0f0b18d54e468), [`325870a`](https://github.com/PostHog/posthog-js/commit/325870a3b6473b1dd302fa66b9a98a02287eb825)]:
  - posthog-js@1.418.11

## 1.7.85

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)
- Updated dependencies [[`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916), [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259)]:
  - @posthog/core@1.48.6
  - posthog-js@1.418.6
  - posthog-node@5.49.2

## 1.7.84

### Patch Changes

- [#4541](https://github.com/PostHog/posthog-js/pull/4541) [`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - Bump `@posthog/cli` to `~0.13.0`, which ships the `release resolve` command the rollup plugin's event release mode spawns.
  (2026-08-19)
- Updated dependencies [[`74d8f5a`](https://github.com/PostHog/posthog-js/commit/74d8f5abd567fa3ec4a746b1c9c3f7c0a64d726c), [`3e0edff`](https://github.com/PostHog/posthog-js/commit/3e0edff32a6a6285876026fae35a402d7faef004)]:
  - @posthog/plugin-utils@1.2.0
  - posthog-js@1.418.2

## 1.7.83

### Patch Changes

- [#4445](https://github.com/PostHog/posthog-js/pull/4445) [`b2a445a`](https://github.com/PostHog/posthog-js/commit/b2a445a32e685ec810edc0abb2eb05edbdaabdef) Thanks [@onmax](https://github.com/onmax)! - Load the browser SDK only on the client and select explicit Nitro 2 or Nitro 3 runtime imports for Nuxt 3, 4, and 5 compatibility.
  (2026-08-17)
- Updated dependencies [[`8d74821`](https://github.com/PostHog/posthog-js/commit/8d74821112fae5e23fb86e4f457cfda03aac10df)]:
  - posthog-js@1.417.4

## 1.7.82

### Patch Changes

- [#4516](https://github.com/PostHog/posthog-js/pull/4516) [`1c5bf6f`](https://github.com/PostHog/posthog-js/commit/1c5bf6fecb1edf49b0cb813d7ee63f2b47ba063e) Thanks [@marandaneto](https://github.com/marandaneto)! - Bump `@posthog/cli` to `~0.11.1`.
  (2026-08-13)
- Updated dependencies [[`c9086de`](https://github.com/PostHog/posthog-js/commit/c9086de42e1c7f102b6cca318c875bdf030d630f), [`b2c6830`](https://github.com/PostHog/posthog-js/commit/b2c683051fae7da40be872666a3e8cadf958f804)]:
  - @posthog/core@1.48.0
  - posthog-node@5.49.0
  - posthog-js@1.416.1

## 1.7.81

### Patch Changes

- [#4277](https://github.com/PostHog/posthog-js/pull/4277) [`060f03a`](https://github.com/PostHog/posthog-js/commit/060f03a0a065e99b11d1e3aaae13362ceb3ea54f) Thanks [@marandaneto](https://github.com/marandaneto)! - Delete uploaded public sourcemaps before Nitro generates its asset manifest to prevent stale entries from causing runtime 500 errors.
  (2026-07-27)

## 1.7.80

### Patch Changes

- [#4055](https://github.com/PostHog/posthog-js/pull/4055) [`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0) Thanks [@marandaneto](https://github.com/marandaneto)! - Retry `/flags` requests that receive HTTP 502 or 504 responses across SDKs that use the shared core flags client.
  (2026-07-02)
- Updated dependencies [[`64e04ba`](https://github.com/PostHog/posthog-js/commit/64e04ba043b25d1f88435c5885132000d3117bb0)]:
  - @posthog/core@1.39.4
  - posthog-node@5.39.3

## 1.7.79

### Patch Changes

- [#4002](https://github.com/PostHog/posthog-js/pull/4002) [`1f16027`](https://github.com/PostHog/posthog-js/commit/1f160272aa45fc0a6a3dca5247ab634f49613558) Thanks [@jojosenthusiast](https://github.com/jojosenthusiast)! - Skip server sourcemap injection when `ssr: false` so client-only builds still upload their sourcemaps instead of failing on the missing server output (#3005).
  (2026-07-01)

## 1.7.78

### Patch Changes

- [#4005](https://github.com/PostHog/posthog-js/pull/4005) [`ace8824`](https://github.com/PostHog/posthog-js/commit/ace8824481b9ab81cee06c03692ca29ed125c168) Thanks [@ioannisj](https://github.com/ioannisj)! - Augment `@nuxt/schema` so `posthogConfig` is a known key on `NuxtConfig`/`NuxtOptions`. Without this, using `posthogConfig` in `nuxt.config.ts` (as the wizard generates) reports a TS2353 error.
  (2026-06-30)

## 1.7.77

### Patch Changes

- [#3886](https://github.com/PostHog/posthog-js/pull/3886) [`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending deprecated no-op top-level `type`, `library`, and `library_version` fields in event batch payloads. Use `properties.$lib` and `properties.$lib_version` for SDK metadata; legacy queued `library` and `library_version` values are used as fallbacks when the official `$` properties are missing.
  (2026-06-18)
- Updated dependencies [[`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561)]:
  - @posthog/core@1.35.2
  - posthog-node@5.38.1

## 1.7.76

### Patch Changes

- [#3837](https://github.com/PostHog/posthog-js/pull/3837) [`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad) Thanks [@marandaneto](https://github.com/marandaneto)! - Add missing bugs metadata to package manifests.
  (2026-06-15)
- Updated dependencies [[`29bf8e3`](https://github.com/PostHog/posthog-js/commit/29bf8e386a4050531e9cfd906c33b75945fcb6ad), [`d3a9462`](https://github.com/PostHog/posthog-js/commit/d3a9462b8b21994764bdd2802973d82ffe472294)]:
  - posthog-js@1.386.7
  - @posthog/core@1.32.4
  - posthog-node@5.37.1
  - @posthog/plugin-utils@1.1.2

## 1.7.75

### Patch Changes

- Updated dependencies [[`5ddfd44`](https://github.com/PostHog/posthog-js/commit/5ddfd44d21ebcc17df65466dd03226e278e4a89d), [`dbf2377`](https://github.com/PostHog/posthog-js/commit/dbf23777e1c14a811c67697684d56145518ebe16), [`21441a8`](https://github.com/PostHog/posthog-js/commit/21441a8203006ca878d89cdd60cd21beec1bb537)]:
  - posthog-js@1.386.3
  - @posthog/core@1.32.3
  - posthog-node@5.36.17

## 1.7.74

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - posthog-js@1.386.2
  - posthog-node@5.36.16

## 1.7.73

### Patch Changes

- Updated dependencies [[`93e0461`](https://github.com/PostHog/posthog-js/commit/93e046108d889a9b5b322f7083d81e29f88bc8a3), [`6da86d0`](https://github.com/PostHog/posthog-js/commit/6da86d047414029c91b9b6f9b24dd4ebc36709ad)]:
  - posthog-js@1.386.1
  - @posthog/core@1.32.1
  - posthog-node@5.36.15

## 1.7.72

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - posthog-js@1.386.0
  - @posthog/core@1.32.0
  - posthog-node@5.36.14

## 1.7.71

### Patch Changes

- Updated dependencies [[`c11794d`](https://github.com/PostHog/posthog-js/commit/c11794dd5fbb73d99bb88600ae487f8f08f625be), [`23b2af1`](https://github.com/PostHog/posthog-js/commit/23b2af19031527c8a9934535915db5d15b6abd94), [`f601c49`](https://github.com/PostHog/posthog-js/commit/f601c496338ed0be8853f94160ee3edca542ac7d)]:
  - posthog-js@1.385.0
  - @posthog/core@1.31.4
  - posthog-node@5.36.13

## 1.7.70

### Patch Changes

- Updated dependencies [[`2d21ada`](https://github.com/PostHog/posthog-js/commit/2d21ada24479c0d4f561dd3b6f5922ce3f8e4afd)]:
  - posthog-js@1.384.3
  - @posthog/core@1.31.3
  - posthog-node@5.36.12

## 1.7.69

### Patch Changes

- Updated dependencies [[`d9462b3`](https://github.com/PostHog/posthog-js/commit/d9462b3567a0b7c9b755552c303814b6fcbe3a97)]:
  - posthog-js@1.384.2
  - @posthog/core@1.31.2
  - posthog-node@5.36.11

## 1.7.68

### Patch Changes

- Updated dependencies [[`0e22d77`](https://github.com/PostHog/posthog-js/commit/0e22d778a439188f32294b5932194efe86ad1e6a)]:
  - posthog-js@1.384.1
  - @posthog/core@1.31.1
  - posthog-node@5.36.10

## 1.7.67

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - posthog-js@1.384.0
  - @posthog/core@1.31.0
  - posthog-node@5.36.9

## 1.7.66

### Patch Changes

- Updated dependencies [[`783ba46`](https://github.com/PostHog/posthog-js/commit/783ba461b0916c3f379c227d08470687d38d0768)]:
  - posthog-js@1.383.3
  - @posthog/core@1.30.14
  - posthog-node@5.36.8

## 1.7.65

### Patch Changes

- [#3775](https://github.com/PostHog/posthog-js/pull/3775) [`018001c`](https://github.com/PostHog/posthog-js/commit/018001cb2e1417aae9a38bdc9338afce2e0d2c25) Thanks [@hpouillot](https://github.com/hpouillot)! - upgrade @posthog/cli version
  (2026-06-09)

## 1.7.64

### Patch Changes

- Updated dependencies [[`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6)]:
  - posthog-js@1.383.2
  - posthog-node@5.36.7
  - @posthog/core@1.30.13

## 1.7.63

### Patch Changes

- Updated dependencies [[`e481b0c`](https://github.com/PostHog/posthog-js/commit/e481b0c9c52b5f67dba351f7f140958f99da9854)]:
  - posthog-js@1.383.1
  - @posthog/core@1.30.12
  - posthog-node@5.36.6

## 1.7.62

### Patch Changes

- Updated dependencies [[`227c9b0`](https://github.com/PostHog/posthog-js/commit/227c9b03c19dcb93d9a15abb1ee6b9523d366767), [`393f9e2`](https://github.com/PostHog/posthog-js/commit/393f9e2a4697c6ffe52402cad6fb8550b48b5e00)]:
  - posthog-js@1.383.0
  - @posthog/core@1.30.11
  - posthog-node@5.36.5

## 1.7.61

### Patch Changes

- Updated dependencies [[`9877710`](https://github.com/PostHog/posthog-js/commit/98777104a586651f27c0838c7377209e556d5511)]:
  - posthog-js@1.382.0
  - @posthog/core@1.30.10
  - posthog-node@5.36.4

## 1.7.60

### Patch Changes

- Updated dependencies [[`a7bd828`](https://github.com/PostHog/posthog-js/commit/a7bd828050d070e1b88eb69c3f9db71c5d08f446)]:
  - posthog-js@1.381.0
  - @posthog/core@1.30.9
  - posthog-node@5.36.3

## 1.7.59

### Patch Changes

- Updated dependencies [[`ced0039`](https://github.com/PostHog/posthog-js/commit/ced00399ed5f44018412d4b4bb214b8252e48bdb)]:
  - posthog-js@1.380.1
  - @posthog/core@1.30.8
  - posthog-node@5.36.2

## 1.7.58

### Patch Changes

- Updated dependencies [[`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7), [`2387084`](https://github.com/PostHog/posthog-js/commit/2387084d4d7e28c606a0b0ab23ac0762dcf904d7)]:
  - posthog-js@1.380.0
  - @posthog/core@1.30.7
  - posthog-node@5.36.1

## 1.7.57

### Patch Changes

- Updated dependencies [[`9287c87`](https://github.com/PostHog/posthog-js/commit/9287c87b7d4cf00160269d0cc648074f27c0847a)]:
  - posthog-node@5.36.0

## 1.7.56

### Patch Changes

- Updated dependencies [[`32de5d2`](https://github.com/PostHog/posthog-js/commit/32de5d2a061f04dc852b1cf31f63af5b86121f46)]:
  - posthog-js@1.379.3
  - @posthog/core@1.30.6
  - posthog-node@5.35.15

## 1.7.55

### Patch Changes

- Updated dependencies [[`374962a`](https://github.com/PostHog/posthog-js/commit/374962a01267a37e9dedf44e0848ece4b3562749)]:
  - posthog-js@1.379.2
  - @posthog/core@1.30.5
  - posthog-node@5.35.14

## 1.7.54

### Patch Changes

- Updated dependencies [[`4a27ced`](https://github.com/PostHog/posthog-js/commit/4a27ced9567cf6aa6d5044fe3a0378f730661cfe), [`1688b38`](https://github.com/PostHog/posthog-js/commit/1688b380a27a57d6439d0bca936019a3fd6d63e2)]:
  - posthog-js@1.379.1
  - @posthog/core@1.30.4
  - posthog-node@5.35.13

## 1.7.53

### Patch Changes

- Updated dependencies [[`c487070`](https://github.com/PostHog/posthog-js/commit/c48707071586135de3357bf94e4165605c93e321)]:
  - posthog-js@1.379.0
  - @posthog/core@1.30.3
  - posthog-node@5.35.12

## 1.7.52

### Patch Changes

- Updated dependencies [[`8fcf40d`](https://github.com/PostHog/posthog-js/commit/8fcf40d3798a107f446dd75b13b81088eac1ab2c)]:
  - posthog-js@1.378.1
  - @posthog/core@1.30.2
  - posthog-node@5.35.11

## 1.7.51

### Patch Changes

- Updated dependencies [[`8181354`](https://github.com/PostHog/posthog-js/commit/8181354cae602f3f2b5e8c5b5bcd2e090e25edcc)]:
  - posthog-js@1.378.0
  - @posthog/core@1.30.1
  - posthog-node@5.35.10

## 1.7.50

### Patch Changes

- Updated dependencies [[`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45), [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - posthog-js@1.377.0
  - posthog-node@5.35.9
  - @posthog/core@1.30.0

## 1.7.49

### Patch Changes

- Updated dependencies [[`663e250`](https://github.com/PostHog/posthog-js/commit/663e250b10df6bcadf42b7938fa3a77fb91f427b)]:
  - posthog-js@1.376.6
  - @posthog/core@1.29.15
  - posthog-node@5.35.8

## 1.7.48

### Patch Changes

- Updated dependencies [[`66cbc59`](https://github.com/PostHog/posthog-js/commit/66cbc5987427d539999834a2db3f0110ba6bd8c5), [`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - posthog-js@1.376.5
  - @posthog/core@1.29.14
  - posthog-node@5.35.7

## 1.7.47

### Patch Changes

- Updated dependencies [[`f59f35a`](https://github.com/PostHog/posthog-js/commit/f59f35ac5a6a0aa98be5f3ea3b88370df8d398aa), [`f01cd93`](https://github.com/PostHog/posthog-js/commit/f01cd939e096820b84666a463a61775ef69ce4c4), [`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874), [`cc71f3f`](https://github.com/PostHog/posthog-js/commit/cc71f3fa1f87838c28a68e593cd3f274f63db397), [`e1ff722`](https://github.com/PostHog/posthog-js/commit/e1ff722bf0bd333ffdf5d077f8f60893aaf7ef5e)]:
  - posthog-js@1.376.4
  - @posthog/core@1.29.13
  - posthog-node@5.35.6

## 1.7.46

### Patch Changes

- Updated dependencies [[`9cac1f6`](https://github.com/PostHog/posthog-js/commit/9cac1f650ed994a067bbffc5ec16b6d4dc65254f)]:
  - posthog-js@1.376.3
  - @posthog/core@1.29.12
  - posthog-node@5.35.5

## 1.7.45

### Patch Changes

- Updated dependencies [[`cafa9cc`](https://github.com/PostHog/posthog-js/commit/cafa9cc786a07613677ec16f2fc9f0c4e833a12c)]:
  - posthog-js@1.376.2
  - @posthog/core@1.29.11
  - posthog-node@5.35.4

## 1.7.44

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10
  - posthog-js@1.376.1
  - posthog-node@5.35.3

## 1.7.43

### Patch Changes

- Updated dependencies [[`5d7a2d3`](https://github.com/PostHog/posthog-js/commit/5d7a2d336befb9c2b7be9ff1961d674623d33901)]:
  - posthog-node@5.35.2

## 1.7.42

### Patch Changes

- [#3661](https://github.com/PostHog/posthog-js/pull/3661) [`f12ee73`](https://github.com/PostHog/posthog-js/commit/f12ee73362545c2fe946a566d76bb14b7d5aa746) Thanks [@rafaeelaudibert](https://github.com/rafaeelaudibert)! - Bump `@posthog/cli` to `~0.7.13`, which drops several unused runtime dependencies (`axios`, `axios-proxy-builder`, `console.table`, `rimraf`).
  (2026-05-22)

## 1.7.41

### Patch Changes

- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda), [`6e8d349`](https://github.com/PostHog/posthog-js/commit/6e8d3495d0a29076aeea5220e19e646aeb7f063f)]:
  - posthog-js@1.376.0
  - @posthog/core@1.29.9
  - posthog-node@5.35.1

## 1.7.40

### Patch Changes

- Updated dependencies [[`2e1d5f4`](https://github.com/PostHog/posthog-js/commit/2e1d5f4081c98a04e6a16f57e42491911453994d), [`18ea8b5`](https://github.com/PostHog/posthog-js/commit/18ea8b53f608607075c93bc18b29be8dfd41eb3f)]:
  - posthog-js@1.375.0
  - posthog-node@5.35.0
  - @posthog/core@1.29.8

## 1.7.39

### Patch Changes

- Updated dependencies [[`f42f371`](https://github.com/PostHog/posthog-js/commit/f42f3710f8e8788ecffce742face8ad34db3ef1c)]:
  - posthog-node@5.34.10

## 1.7.38

### Patch Changes

- Updated dependencies [[`87e2145`](https://github.com/PostHog/posthog-js/commit/87e2145b5d09ed8a24df1fc337dad5c3c90c1b8a), [`4f87827`](https://github.com/PostHog/posthog-js/commit/4f87827dda9c102a6deded986f2afd9fdddfb2e5), [`280832b`](https://github.com/PostHog/posthog-js/commit/280832b50b4c058e010436c4aab861cb143577c1)]:
  - posthog-js@1.374.4
  - @posthog/core@1.29.7
  - posthog-node@5.34.9

## 1.7.37

### Patch Changes

- Updated dependencies [[`12ef3f6`](https://github.com/PostHog/posthog-js/commit/12ef3f63d18831b8ceffe7e81cea07d0c8a392a7)]:
  - posthog-node@5.34.8
  - posthog-js@1.374.3

## 1.7.36

### Patch Changes

- Updated dependencies [[`557b893`](https://github.com/PostHog/posthog-js/commit/557b8934aa0b990184e0376fb1fc28433ad336c6), [`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - posthog-js@1.374.3
  - @posthog/core@1.29.6
  - posthog-node@5.34.7

## 1.7.35

### Patch Changes

- Updated dependencies [[`e119eec`](https://github.com/PostHog/posthog-js/commit/e119eec0e4eaa3d6501d87cb745f25bbf247dcf7)]:
  - posthog-node@5.34.6

## 1.7.34

### Patch Changes

- Updated dependencies [[`df91995`](https://github.com/PostHog/posthog-js/commit/df919950f298741980ed302828736cbf6785b1eb)]:
  - posthog-js@1.374.2
  - @posthog/core@1.29.5
  - posthog-node@5.34.5

## 1.7.33

### Patch Changes

- Updated dependencies [[`07a0f5f`](https://github.com/PostHog/posthog-js/commit/07a0f5f7a25f9867047dd6c633b881f45caef72c)]:
  - posthog-js@1.374.1
  - @posthog/core@1.29.4
  - posthog-node@5.34.4

## 1.7.32

### Patch Changes

- Updated dependencies [[`3c0a09f`](https://github.com/PostHog/posthog-js/commit/3c0a09f05ab768b94b5518a3109e44a5c9f33c70), [`594ea11`](https://github.com/PostHog/posthog-js/commit/594ea1146045d49080f6dfd951b037c13278e975)]:
  - posthog-js@1.374.0
  - @posthog/core@1.29.3
  - posthog-node@5.34.3

## 1.7.31

### Patch Changes

- Updated dependencies [[`221973e`](https://github.com/PostHog/posthog-js/commit/221973e4a2a50196ffb5c45c468f3de812ed82cf)]:
  - posthog-js@1.373.5
  - @posthog/core@1.29.2
  - posthog-node@5.34.2

## 1.7.30

### Patch Changes

- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1
  - posthog-js@1.373.4
  - posthog-node@5.34.1

## 1.7.29

### Patch Changes

- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0
  - posthog-node@5.34.0
  - posthog-js@1.373.3

## 1.7.28

### Patch Changes

- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - posthog-js@1.373.2
  - @posthog/core@1.28.7
  - posthog-node@5.33.7

## 1.7.27

### Patch Changes

- Updated dependencies [[`7d027bc`](https://github.com/PostHog/posthog-js/commit/7d027bcfef3f0ffa47bdb31cd41f07784c2f2e7c)]:
  - posthog-js@1.373.1
  - @posthog/core@1.28.6
  - posthog-node@5.33.6

## 1.7.26

### Patch Changes

- [#3560](https://github.com/PostHog/posthog-js/pull/3560) [`4d3f654`](https://github.com/PostHog/posthog-js/commit/4d3f65447db38d1effc44f016218cbe1a1063726) Thanks [@marandaneto](https://github.com/marandaneto)! - Fix Vue error capture to report the Nuxt error info string instead of the component instance.
  (2026-05-11)
- Updated dependencies [[`4c0c7d9`](https://github.com/PostHog/posthog-js/commit/4c0c7d9f48e6f4f5301f8208285191f62dc8407a), [`3511848`](https://github.com/PostHog/posthog-js/commit/3511848fd03bd77b117dccc6f06237a06d38d618), [`0a835fa`](https://github.com/PostHog/posthog-js/commit/0a835fa1d5db988d508aa023240ab5b4b50f0969)]:
  - posthog-js@1.373.0
  - @posthog/core@1.28.5
  - posthog-node@5.33.5

## 1.7.25

### Patch Changes

- Updated dependencies [[`d120042`](https://github.com/PostHog/posthog-js/commit/d12004237985bc552423e31e75bb0fa42d0921ca), [`94a5ba0`](https://github.com/PostHog/posthog-js/commit/94a5ba0cf6d3a0f943517a126a59f52baa77f2fe)]:
  - posthog-js@1.372.10
  - @posthog/core@1.28.4
  - posthog-node@5.33.4

## 1.7.24

### Patch Changes

- Updated dependencies [[`026e09d`](https://github.com/PostHog/posthog-js/commit/026e09d3d540ce39c06e88cd39db6c08403e855d)]:
  - posthog-js@1.372.9
  - @posthog/core@1.28.3
  - posthog-node@5.33.3

## 1.7.23

### Patch Changes

- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2
  - posthog-node@5.33.2
  - posthog-js@1.372.8

## 1.7.22

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1
  - posthog-js@1.372.7
  - posthog-node@5.33.1

## 1.7.21

### Patch Changes

- Updated dependencies [[`f8bc02f`](https://github.com/PostHog/posthog-js/commit/f8bc02f946b51f27f55f97351ca8d81a1fa54e9d)]:
  - posthog-node@5.33.0

## 1.7.20

### Patch Changes

- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - posthog-js@1.372.6
  - @posthog/core@1.28.0
  - posthog-node@5.32.1

## 1.7.19

### Patch Changes

- Updated dependencies [[`70ba8f8`](https://github.com/PostHog/posthog-js/commit/70ba8f84649680a8c5e85b0deae00741075dc21b)]:
  - posthog-node@5.32.0

## 1.7.18

### Patch Changes

- Updated dependencies [[`974e4b2`](https://github.com/PostHog/posthog-js/commit/974e4b273d36399e9491c88eb0a95aa23bca69b3)]:
  - posthog-node@5.31.0

## 1.7.17

### Patch Changes

- Updated dependencies [[`c726aae`](https://github.com/PostHog/posthog-js/commit/c726aaea62483509469317870e6c3a3bedee3f18)]:
  - posthog-js@1.372.5
  - @posthog/core@1.27.9
  - posthog-node@5.30.8

## 1.7.16

### Patch Changes

- Updated dependencies [[`5a6b2a5`](https://github.com/PostHog/posthog-js/commit/5a6b2a55c015345909f93f744ebddd618e1fc85d)]:
  - posthog-js@1.372.4
  - @posthog/core@1.27.8
  - posthog-node@5.30.7

## 1.7.15

### Patch Changes

- Updated dependencies [[`5b8efc3`](https://github.com/PostHog/posthog-js/commit/5b8efc35d9acf77db2d6979ffa4b655b5f279721)]:
  - posthog-js@1.372.3
  - @posthog/core@1.27.7
  - posthog-node@5.30.6

## 1.7.14

### Patch Changes

- Updated dependencies [[`cba2570`](https://github.com/PostHog/posthog-js/commit/cba25700dca2e8d8e138ea6034bd42dc9d002596)]:
  - posthog-js@1.372.2
  - @posthog/core@1.27.6
  - posthog-node@5.30.5

## 1.7.13

### Patch Changes

- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5
  - posthog-js@1.372.1
  - posthog-node@5.30.4

## 1.7.12

### Patch Changes

- Updated dependencies [[`eaa1322`](https://github.com/PostHog/posthog-js/commit/eaa1322bcbf6606bb188f84ac64246a8cfb22256)]:
  - posthog-js@1.372.0
  - @posthog/core@1.27.4
  - posthog-node@5.30.3

## 1.7.11

### Patch Changes

- Updated dependencies [[`3c4fc1e`](https://github.com/PostHog/posthog-js/commit/3c4fc1e70f3f2394fbdd141efda44bdbddbb9062)]:
  - posthog-js@1.371.4
  - @posthog/core@1.27.3
  - posthog-node@5.30.2

## 1.7.10

### Patch Changes

- Updated dependencies [[`61cf83e`](https://github.com/PostHog/posthog-js/commit/61cf83efbd0dd846ace9281b001daa0d633fcd8c), [`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - posthog-js@1.371.3
  - @posthog/core@1.27.2
  - posthog-node@5.30.1

## 1.7.9

### Patch Changes

- Updated dependencies [[`eadbcd7`](https://github.com/PostHog/posthog-js/commit/eadbcd7b15e48e6d04f7cac487df25db2f73e9a7)]:
  - posthog-node@5.30.0

## 1.7.8

### Patch Changes

- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - posthog-js@1.371.2
  - @posthog/core@1.27.1
  - posthog-node@5.29.7

## 1.7.7

### Patch Changes

- Updated dependencies [[`2da17e8`](https://github.com/PostHog/posthog-js/commit/2da17e8c94b2705cb5852a9fe993925bf1e24b55)]:
  - posthog-js@1.371.1

## 1.7.6

### Patch Changes

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - posthog-js@1.371.0
  - @posthog/core@1.27.0
  - posthog-node@5.29.6

## 1.7.5

### Patch Changes

- Updated dependencies [[`6f19ce8`](https://github.com/PostHog/posthog-js/commit/6f19ce8fed80f81e75552c5725b648e5f2e53634)]:
  - posthog-js@1.370.1

## 1.7.4

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - posthog-js@1.370.0
  - @posthog/core@1.26.0
  - posthog-node@5.29.5

## 1.7.3

### Patch Changes

- Updated dependencies [[`b26c57c`](https://github.com/PostHog/posthog-js/commit/b26c57c31574c6e2fddcf6a98551421fe90b559d)]:
  - posthog-node@5.29.4

## 1.7.2

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)
- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3
  - @posthog/plugin-utils@1.1.1
  - posthog-node@5.29.3
  - posthog-js@1.369.5

## 1.7.1

### Patch Changes

- Updated dependencies [[`d61bce1`](https://github.com/PostHog/posthog-js/commit/d61bce11b4bd3abe95bcc76960bde585945a7edc)]:
  - posthog-js@1.369.4

## 1.7.0

### Minor Changes

- [#3418](https://github.com/PostHog/posthog-js/pull/3418) [`04d276c`](https://github.com/PostHog/posthog-js/commit/04d276c340d97ee557d62d5df3ad1335fefda652) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Add `build` to sourcemaps config, forwarded to posthog-cli as `--build`. Lets consumers of the bundler plugins (webpack, rollup, nextjs-config, nuxt) attach a build number as release metadata. Requires posthog-cli >= 0.7.8.
  (2026-04-19)

### Patch Changes

- Updated dependencies [[`04d276c`](https://github.com/PostHog/posthog-js/commit/04d276c340d97ee557d62d5df3ad1335fefda652)]:
  - @posthog/plugin-utils@1.1.0

## 1.6.16

### Patch Changes

- Updated dependencies [[`ea08727`](https://github.com/PostHog/posthog-js/commit/ea087272bbe210e5610c9271aa1194776e927353), [`3d8b2e2`](https://github.com/PostHog/posthog-js/commit/3d8b2e282927d0c09670b3f112c7dc159cebf059)]:
  - posthog-js@1.369.3

## 1.6.15

### Patch Changes

- Updated dependencies [[`4a65604`](https://github.com/PostHog/posthog-js/commit/4a65604775fe87c47e5fbdb5f03673f2481c26ea)]:
  - posthog-js@1.369.2

## 1.6.14

### Patch Changes

- Updated dependencies [[`85ae4d9`](https://github.com/PostHog/posthog-js/commit/85ae4d9e2bb4e3f487c9b27fc581ed38c1a82c99), [`00cd1ce`](https://github.com/PostHog/posthog-js/commit/00cd1cef1d2d8a02339997bd3156aa1e395bea40)]:
  - posthog-js@1.369.1

## 1.6.13

### Patch Changes

- Updated dependencies [[`eea5260`](https://github.com/PostHog/posthog-js/commit/eea5260bbd58fb8b2d7f0550bb03d741aaab376a), [`b1fd228`](https://github.com/PostHog/posthog-js/commit/b1fd228eab45dc688b769378afa96a0f74167fab)]:
  - posthog-js@1.369.0

## 1.6.12

### Patch Changes

- Updated dependencies [[`f1bea33`](https://github.com/PostHog/posthog-js/commit/f1bea33f64800c187f09a0989426ea0e73f43128)]:
  - posthog-js@1.368.2

## 1.6.11

### Patch Changes

- Updated dependencies [[`d7c71b1`](https://github.com/PostHog/posthog-js/commit/d7c71b1316720d972e41b63987ef57512d615ea7)]:
  - posthog-js@1.368.1

## 1.6.10

### Patch Changes

- Updated dependencies [[`3fcf5c4`](https://github.com/PostHog/posthog-js/commit/3fcf5c449b3fe10ce187d40ea03425de9f94e85f), [`f5fe0a8`](https://github.com/PostHog/posthog-js/commit/f5fe0a8b11457a33c02029162a43e4eb2d3cb2d9)]:
  - posthog-js@1.368.0

## 1.6.9

### Patch Changes

- Updated dependencies [[`353be9a`](https://github.com/PostHog/posthog-js/commit/353be9a878fe209a032f2d70376ece78ee67303c)]:
  - posthog-js@1.367.0

## 1.6.8

### Patch Changes

- Updated dependencies [[`575e354`](https://github.com/PostHog/posthog-js/commit/575e354d0040bd83ac698495a4f0a07dece83eb3)]:
  - posthog-js@1.366.2

## 1.6.7

### Patch Changes

- Updated dependencies [[`802bf39`](https://github.com/PostHog/posthog-js/commit/802bf3919304f66694788bf0cb93e457326ab44b)]:
  - posthog-js@1.366.1

## 1.6.6

### Patch Changes

- Updated dependencies [[`b599672`](https://github.com/PostHog/posthog-js/commit/b5996729b1d30fb99429c509e6a85ef8d7aca955)]:
  - posthog-js@1.366.0

## 1.6.5

### Patch Changes

- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2
  - posthog-node@5.29.2
  - posthog-js@1.365.5

## 1.6.4

### Patch Changes

- Updated dependencies [[`3939856`](https://github.com/PostHog/posthog-js/commit/3939856b917a3bad696cb7e5da73d4d50c3e0c53)]:
  - posthog-js@1.365.4

## 1.6.3

### Patch Changes

- Updated dependencies [[`dbdddca`](https://github.com/PostHog/posthog-js/commit/dbdddcad578adf282f620d2afcd5808600a9c287)]:
  - posthog-js@1.365.3

## 1.6.2

### Patch Changes

- Updated dependencies [[`c387f6d`](https://github.com/PostHog/posthog-js/commit/c387f6dc146c9c09640e471e66043ad832b0476e)]:
  - posthog-js@1.365.2

## 1.6.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1
  - posthog-js@1.365.1
  - posthog-node@5.29.1

## 1.6.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - posthog-js@1.365.0
  - @posthog/core@1.25.0
  - posthog-node@5.29.0

## 1.5.103

### Patch Changes

- Updated dependencies [[`b25b689`](https://github.com/PostHog/posthog-js/commit/b25b68967f7e85317e2aacb8ecc4dc66a95095eb)]:
  - posthog-js@1.364.7

## 1.5.102

### Patch Changes

- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5), [`68cd4e5`](https://github.com/PostHog/posthog-js/commit/68cd4e5f1133b95bcb87c382a0ae5f1bcb96903d)]:
  - @posthog/core@1.24.6
  - posthog-js@1.364.6
  - posthog-node@5.28.11

## 1.5.101

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371), [`c5feb5c`](https://github.com/PostHog/posthog-js/commit/c5feb5c35eefe0a459facc3b72752ab7d6696c1c), [`7b944fc`](https://github.com/PostHog/posthog-js/commit/7b944fc2a6099c0dfa4aa28f55872bd226b17b37)]:
  - @posthog/core@1.24.5
  - @posthog/plugin-utils@1.0.1
  - posthog-js@1.364.5
  - posthog-node@5.28.10

## 1.5.100

### Patch Changes

- Updated dependencies [[`2365df5`](https://github.com/PostHog/posthog-js/commit/2365df5c420fb88dccb74c85beeb058be92eb66e)]:
  - posthog-js@1.364.4

## 1.5.99

### Patch Changes

- Updated dependencies [[`bab5f3a`](https://github.com/PostHog/posthog-js/commit/bab5f3a0c061dc48c2b573136c03758a3ba3c301)]:
  - posthog-js@1.364.3

## 1.5.98

### Patch Changes

- Updated dependencies [[`341caaf`](https://github.com/PostHog/posthog-js/commit/341caaf627d752b35a3b9461a8b1f1fd532f306f), [`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - posthog-js@1.364.2
  - @posthog/core@1.24.4
  - posthog-node@5.28.9

## 1.5.97

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3
  - posthog-js@1.364.1
  - posthog-node@5.28.8

## 1.5.96

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40), [`00a5079`](https://github.com/PostHog/posthog-js/commit/00a50795a16e9274fc6b4ea642b4a5e270f07222)]:
  - posthog-js@1.364.0
  - @posthog/core@1.24.2
  - posthog-node@5.28.7

## 1.5.95

### Patch Changes

- Updated dependencies [[`32edaad`](https://github.com/PostHog/posthog-js/commit/32edaadd509e32a3a679142ccb704fd9e404d1a2)]:
  - posthog-js@1.363.6

## 1.5.94

### Patch Changes

- Updated dependencies [[`5784dca`](https://github.com/PostHog/posthog-js/commit/5784dcaeb71f7e67d9c9df28f116886a573d19df)]:
  - posthog-node@5.28.6

## 1.5.93

### Patch Changes

- Updated dependencies [[`c59dc90`](https://github.com/PostHog/posthog-js/commit/c59dc90e167f2e1dc3fc4e53d2d716f9dc5e3c70), [`ba08262`](https://github.com/PostHog/posthog-js/commit/ba08262a0bcf4ae1db3ef3bb841e0ad07002fbea)]:
  - posthog-js@1.363.5

## 1.5.92

### Patch Changes

- Updated dependencies [[`664a11b`](https://github.com/PostHog/posthog-js/commit/664a11b083cf0a92630676207abb52aeb6a7c1e9)]:
  - posthog-js@1.363.4

## 1.5.91

### Patch Changes

- Updated dependencies [[`42fbd41`](https://github.com/PostHog/posthog-js/commit/42fbd4190ac4c4ce850158407512d15fa2e590c8)]:
  - posthog-js@1.363.3

## 1.5.90

### Patch Changes

- Updated dependencies [[`e5ef520`](https://github.com/PostHog/posthog-js/commit/e5ef5201bf764aac11a765549f9561010d3b4329), [`1435ec8`](https://github.com/PostHog/posthog-js/commit/1435ec8bb64dd6ac8f5359630b7f01b051cc5fe6)]:
  - posthog-js@1.363.2

## 1.5.89

### Patch Changes

- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1
  - posthog-js@1.363.1
  - posthog-node@5.28.5

## 1.5.88

### Patch Changes

- Updated dependencies [[`7efa558`](https://github.com/PostHog/posthog-js/commit/7efa558fa0a5e3355d4f3c7974ec20b6a1b810b4), [`1acd6fd`](https://github.com/PostHog/posthog-js/commit/1acd6fdfaaa46da71ca15bba2916c3bb81c3e7ef)]:
  - posthog-js@1.363.0

## 1.5.87

### Patch Changes

- Updated dependencies [[`ff8a93e`](https://github.com/PostHog/posthog-js/commit/ff8a93e99bb9bab98d02074d84973430d279a29d), [`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - posthog-js@1.362.0
  - @posthog/core@1.24.0
  - posthog-node@5.28.4

## 1.5.86

### Patch Changes

- Updated dependencies [[`c265d62`](https://github.com/PostHog/posthog-js/commit/c265d6207c43986d0599ad2464df53e2b813f08c)]:
  - posthog-js@1.361.1

## 1.5.85

### Patch Changes

- Updated dependencies [[`bf4f078`](https://github.com/PostHog/posthog-js/commit/bf4f078096c506906afecb1dbe9fc31100900a0f), [`8773fdf`](https://github.com/PostHog/posthog-js/commit/8773fdfdb87980da3db1f141099577424b35153b), [`697e423`](https://github.com/PostHog/posthog-js/commit/697e4237ca945caa33b26f35872951ad0e7530d4), [`552c018`](https://github.com/PostHog/posthog-js/commit/552c01843b9ae1fbf8fdf1a2e98e0b7fdc37c851), [`e4a58d0`](https://github.com/PostHog/posthog-js/commit/e4a58d0a071c7605a69ae4492efd895cd50047bd), [`fe1fd7b`](https://github.com/PostHog/posthog-js/commit/fe1fd7b222b2ca51164e01fceca892628efac89c)]:
  - posthog-js@1.361.0
  - posthog-node@5.28.3

## 1.5.84

### Patch Changes

- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4
  - posthog-js@1.360.2
  - posthog-node@5.28.2

## 1.5.83

### Patch Changes

- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3
  - posthog-js@1.360.1
  - posthog-node@5.28.1

## 1.5.82

### Patch Changes

- Updated dependencies [[`db089fd`](https://github.com/PostHog/posthog-js/commit/db089fd81f35a9c5e825c43853a870a17c916ce0), [`c5a37cb`](https://github.com/PostHog/posthog-js/commit/c5a37cbc248515ff5333f425ffa270136169d47f)]:
  - posthog-js@1.360.0

## 1.5.81

### Patch Changes

- Updated dependencies [[`2b0cd52`](https://github.com/PostHog/posthog-js/commit/2b0cd52bac03b50322c497eb1f2fd070e54c83b4)]:
  - posthog-js@1.359.1

## 1.5.80

### Patch Changes

- Updated dependencies [[`9180726`](https://github.com/PostHog/posthog-js/commit/91807266924dd6bf4689d94f1480158c38ec7ca3)]:
  - posthog-js@1.359.0

## 1.5.79

### Patch Changes

- Updated dependencies [[`33e9fb4`](https://github.com/PostHog/posthog-js/commit/33e9fb4b3fae3676e10bdc2b0990e8ec229dd5be)]:
  - posthog-node@5.28.0

## 1.5.78

### Patch Changes

- Updated dependencies [[`4601bbc`](https://github.com/PostHog/posthog-js/commit/4601bbc3d8456ce36ea1065a44101415501d4729)]:
  - posthog-node@5.27.1

## 1.5.77

### Patch Changes

- Updated dependencies [[`9f41d26`](https://github.com/PostHog/posthog-js/commit/9f41d26d460d1dae557a37a1bec9575a785322e9), [`9d0df0e`](https://github.com/PostHog/posthog-js/commit/9d0df0e9fe9b2439526d730df0e2cb7cd4868fee)]:
  - posthog-js@1.358.1

## 1.5.76

### Patch Changes

- Updated dependencies [[`2eff595`](https://github.com/PostHog/posthog-js/commit/2eff595e137f2b430092ec4330a42261fb470764)]:
  - posthog-node@5.27.0

## 1.5.75

### Patch Changes

- Updated dependencies [[`20c1ff2`](https://github.com/PostHog/posthog-js/commit/20c1ff2ac07705303aaf329a5b0143e89adec453), [`0e08337`](https://github.com/PostHog/posthog-js/commit/0e083378a1ee9133427b40b0a9350f7cfc902244)]:
  - posthog-js@1.358.0

## 1.5.74

### Patch Changes

- Updated dependencies [[`f485c92`](https://github.com/PostHog/posthog-js/commit/f485c9217d17aae68ceb257420463946163d0060)]:
  - posthog-js@1.357.2

## 1.5.73

### Patch Changes

- [#3182](https://github.com/PostHog/posthog-js/pull/3182) [`2304af0`](https://github.com/PostHog/posthog-js/commit/2304af092b4da4d5480f40f1fb8f748ce89e8c25) Thanks [@marandaneto](https://github.com/marandaneto)! - refactor: use `getFeatureFlagResult` instead of deprecated `getFeatureFlagPayload` internally
  (2026-03-02)

## 1.5.72

### Patch Changes

- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347), [`91223c5`](https://github.com/PostHog/posthog-js/commit/91223c5577c1dc6baf02c39ae708d840ff0ffcea)]:
  - @posthog/core@1.23.2
  - posthog-js@1.357.1
  - posthog-node@5.26.2

## 1.5.71

### Patch Changes

- Updated dependencies [[`0dce119`](https://github.com/PostHog/posthog-js/commit/0dce11905e62737033f59294252f5f390212cf33), [`4f885c0`](https://github.com/PostHog/posthog-js/commit/4f885c067f3e46398629f4163a204206e71d4757)]:
  - posthog-js@1.357.0

## 1.5.70

### Patch Changes

- Updated dependencies [[`0dc03b0`](https://github.com/PostHog/posthog-js/commit/0dc03b02c6dc69dab3038efa2d2a56785e2fa276), [`e9127d8`](https://github.com/PostHog/posthog-js/commit/e9127d8d98f21886d1ca2f3b193a443c7a837b5f), [`6ee5f12`](https://github.com/PostHog/posthog-js/commit/6ee5f12254f8504ea317d587ba9244775f0e4344), [`186871a`](https://github.com/PostHog/posthog-js/commit/186871a277928a4c6ad010fc9b2ea6525cc3f61e), [`87bae20`](https://github.com/PostHog/posthog-js/commit/87bae20a1ff9a7153a699e8e81de3ea16db2541e), [`2e46959`](https://github.com/PostHog/posthog-js/commit/2e46959e3b88a6571d1a0e60cdd0ef5a2db1a02b)]:
  - posthog-node@5.26.1
  - posthog-js@1.356.2

## 1.5.69

### Patch Changes

- Updated dependencies [[`a500d14`](https://github.com/PostHog/posthog-js/commit/a500d141a13cee832b75e58e92f2239b9df9c6a7)]:
  - posthog-js@1.356.1

## 1.5.68

### Patch Changes

- Updated dependencies [[`ec54fd8`](https://github.com/PostHog/posthog-js/commit/ec54fd8fcfda496879e456361fb97de504063393), [`a47179c`](https://github.com/PostHog/posthog-js/commit/a47179c1d007d17e2f65848c98b66cba2b706e65), [`d741668`](https://github.com/PostHog/posthog-js/commit/d741668f6f966c729308d3b71fd7deebe16411f0)]:
  - posthog-js@1.356.0

## 1.5.67

### Patch Changes

- Updated dependencies [[`1d3f14c`](https://github.com/PostHog/posthog-js/commit/1d3f14cadfe49a83d70d1efd778c1a24268b0f4f)]:
  - posthog-js@1.355.0

## 1.5.66

### Patch Changes

- Updated dependencies [[`d6fd9c9`](https://github.com/PostHog/posthog-js/commit/d6fd9c9c60564da2b095e6b83100a45676ea0f12)]:
  - posthog-js@1.354.4

## 1.5.65

### Patch Changes

- Updated dependencies [[`77261d8`](https://github.com/PostHog/posthog-js/commit/77261d8a27e64e2f7b80db60a25616e9f1aa0959)]:
  - posthog-js@1.354.3

## 1.5.64

### Patch Changes

- Updated dependencies [[`67cf41e`](https://github.com/PostHog/posthog-js/commit/67cf41e10cdca853b39f37d8b16b5dee37e0283a)]:
  - posthog-js@1.354.2

## 1.5.63

### Patch Changes

- Updated dependencies [[`9ae20e7`](https://github.com/PostHog/posthog-js/commit/9ae20e7cde5d474da1d52ae3b77929b4f4adb54e)]:
  - posthog-js@1.354.1

## 1.5.62

### Patch Changes

- Updated dependencies [[`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd), [`4d0c783`](https://github.com/PostHog/posthog-js/commit/4d0c783fadac64718da01d1773a65f1d350f8201), [`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd)]:
  - posthog-node@5.26.0
  - posthog-js@1.354.0

## 1.5.61

### Patch Changes

- Updated dependencies [[`0b86924`](https://github.com/PostHog/posthog-js/commit/0b86924ac25445686618cf36c2bfe58f1bcee9e7)]:
  - posthog-js@1.353.1

## 1.5.60

### Patch Changes

- Updated dependencies [[`fba7e5b`](https://github.com/PostHog/posthog-js/commit/fba7e5bcf67d3a7e5b55b6bb95a0dcb637f56f6a)]:
  - posthog-js@1.353.0

## 1.5.59

### Patch Changes

- Updated dependencies [[`301e75a`](https://github.com/PostHog/posthog-js/commit/301e75a8ecd7a983fc634d9ad9b521c8007a51d1)]:
  - posthog-node@5.25.0

## 1.5.58

### Patch Changes

- Updated dependencies [[`6bfa003`](https://github.com/PostHog/posthog-js/commit/6bfa003116aa8ef65fe605c29ffee711f4d39b74), [`ad26474`](https://github.com/PostHog/posthog-js/commit/ad26474d8964798ee3e10b6cfdf14f1cbd0969ac)]:
  - posthog-js@1.352.1

## 1.5.57

### Patch Changes

- Updated dependencies [[`c3c9780`](https://github.com/PostHog/posthog-js/commit/c3c978053bda3466df47e244ec05812aecd01f1f)]:
  - posthog-js@1.352.0

## 1.5.56

### Patch Changes

- Updated dependencies [[`2649a9a`](https://github.com/PostHog/posthog-js/commit/2649a9a6eeef19c67036c1298b5b5b6ba61eda8e)]:
  - posthog-js@1.351.4

## 1.5.55

### Patch Changes

- Updated dependencies [[`1a53e8c`](https://github.com/PostHog/posthog-js/commit/1a53e8c7042575905e9fd9efa7b336c51f110e60)]:
  - posthog-js@1.351.3

## 1.5.54

### Patch Changes

- Updated dependencies [[`d964a31`](https://github.com/PostHog/posthog-js/commit/d964a31414cbf5358e22af1e383ba44e1801ccdb)]:
  - posthog-js@1.351.2

## 1.5.53

### Patch Changes

- Updated dependencies [[`c0b911d`](https://github.com/PostHog/posthog-js/commit/c0b911da06333e4fbc153c7ccaec5552127cc78b)]:
  - posthog-js@1.351.1

## 1.5.52

### Patch Changes

- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971), [`8655261`](https://github.com/PostHog/posthog-js/commit/8655261ad362c0001f1c86a5330b634421143733)]:
  - posthog-js@1.351.0
  - @posthog/core@1.23.1
  - posthog-node@5.24.17

## 1.5.51

### Patch Changes

- Updated dependencies [[`1b47203`](https://github.com/PostHog/posthog-js/commit/1b47203a5cc1b8f76e224101975e462cd777e2ee)]:
  - posthog-js@1.350.0

## 1.5.50

### Patch Changes

- Updated dependencies [[`f707ec9`](https://github.com/PostHog/posthog-js/commit/f707ec95e4b718bffe48e3e6be9afbc855b39f8f)]:
  - posthog-js@1.349.0

## 1.5.49

### Patch Changes

- Updated dependencies [[`c4ca045`](https://github.com/PostHog/posthog-js/commit/c4ca0450e6bbd39e7e90c442776ba0cf0b848ce4), [`b11c3c5`](https://github.com/PostHog/posthog-js/commit/b11c3c58fe14121cda89bc48aeabf817ae44a8d0), [`d36a6ed`](https://github.com/PostHog/posthog-js/commit/d36a6ed75c68742b07863fed0e7a64ad3f842c8d), [`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - posthog-js@1.348.0
  - @posthog/core@1.23.0
  - posthog-node@5.24.16

## 1.5.48

### Patch Changes

- Updated dependencies [[`0d30218`](https://github.com/PostHog/posthog-js/commit/0d30218b3087f27104408e873a3421e3ba27633d), [`f19b7f2`](https://github.com/PostHog/posthog-js/commit/f19b7f2df37d24b81f57477497f21196006b72e7)]:
  - posthog-js@1.347.2

## 1.5.47

### Patch Changes

- Updated dependencies [[`312b785`](https://github.com/PostHog/posthog-js/commit/312b78520c68d02efd7b2f22ca3ed4c30911b045)]:
  - posthog-js@1.347.1

## 1.5.46

### Patch Changes

- Updated dependencies [[`9c078ac`](https://github.com/PostHog/posthog-js/commit/9c078ac771d09ad2e9df3c796cc4be01d949a806), [`512d578`](https://github.com/PostHog/posthog-js/commit/512d5785488a4fb507ef1edf2a5b1788e8c17e86)]:
  - posthog-js@1.347.0

## 1.5.45

### Patch Changes

- Updated dependencies [[`0d730bd`](https://github.com/PostHog/posthog-js/commit/0d730bd8d6786bf9dc5a818caaa47e378531bd0c)]:
  - posthog-js@1.346.0

## 1.5.44

### Patch Changes

- [#3076](https://github.com/PostHog/posthog-js/pull/3076) [`91234bb`](https://github.com/PostHog/posthog-js/commit/91234bb015ff18b1a95f08448053e7b75730ed81) Thanks [@hpouillot](https://github.com/hpouillot)! - rename sourcemaps config variables with `releaseName`, `releaseVersion`, `projectId`
  (2026-02-12)

## 1.5.43

### Patch Changes

- Updated dependencies [[`7437982`](https://github.com/PostHog/posthog-js/commit/7437982efa2c7a7a9ede563ddd97beba5c70d650)]:
  - posthog-js@1.345.5

## 1.5.42

### Patch Changes

- Updated dependencies [[`4e7fda9`](https://github.com/PostHog/posthog-js/commit/4e7fda93be4fe2afbbe9d11dd9b1b6517a37573d)]:
  - posthog-js@1.345.4

## 1.5.41

### Patch Changes

- Updated dependencies [[`0acf16f`](https://github.com/PostHog/posthog-js/commit/0acf16fcbf8c32d5f28b86b6fa200271ad0b647e), [`50ebdfb`](https://github.com/PostHog/posthog-js/commit/50ebdfb26306bdaaeaa081fb4b3722030e3c4378)]:
  - @posthog/core@1.22.0
  - posthog-js@1.345.3
  - posthog-node@5.24.15

## 1.5.40

### Patch Changes

- Updated dependencies [[`4580975`](https://github.com/PostHog/posthog-js/commit/4580975b499069a60567e2844cfb0d8970ca641d)]:
  - posthog-js@1.345.2

## 1.5.39

### Patch Changes

- Updated dependencies [[`de43d70`](https://github.com/PostHog/posthog-js/commit/de43d70e5d94f74cf58745695968eee09fbc64b6)]:
  - posthog-js@1.345.1

## 1.5.38

### Patch Changes

- Updated dependencies [[`fe8090c`](https://github.com/PostHog/posthog-js/commit/fe8090c00f0122ed4aad37465f43480c50392506), [`90db5d4`](https://github.com/PostHog/posthog-js/commit/90db5d48d7ef0bff0ece31fa9a1047c10b76aa55)]:
  - posthog-js@1.345.0

## 1.5.37

### Patch Changes

- Updated dependencies [[`afdf746`](https://github.com/PostHog/posthog-js/commit/afdf7467ecff7bf8ed8f1645de0d370808c3ee9a), [`d578824`](https://github.com/PostHog/posthog-js/commit/d578824395ceba3b854970c2a7723e97466d9e9d)]:
  - posthog-js@1.344.0
  - @posthog/core@1.21.0
  - posthog-node@5.24.14

## 1.5.36

### Patch Changes

- Updated dependencies [[`846a7f2`](https://github.com/PostHog/posthog-js/commit/846a7f23044cb65c458ee31cdbd6e8c93a73d3bf)]:
  - posthog-node@5.24.13

## 1.5.35

### Patch Changes

- Updated dependencies [[`e055f9a`](https://github.com/PostHog/posthog-js/commit/e055f9a344d7c11309c56444383f79df335a5c51)]:
  - @posthog/core@1.20.2
  - posthog-js@1.343.2
  - posthog-node@5.24.12

## 1.5.34

### Patch Changes

- Updated dependencies [[`aa712a3`](https://github.com/PostHog/posthog-js/commit/aa712a37265c7f1bb4ac9532fe440f696115c3a2)]:
  - posthog-js@1.343.1

## 1.5.33

### Patch Changes

- Updated dependencies [[`8d9bb16`](https://github.com/PostHog/posthog-js/commit/8d9bb16ea664fbd83529715edf1e330d45832e2d), [`dd3328f`](https://github.com/PostHog/posthog-js/commit/dd3328f82f56777217e0672f33d04924aff9b69f)]:
  - posthog-js@1.343.0

## 1.5.32

### Patch Changes

- Updated dependencies [[`8f75dae`](https://github.com/PostHog/posthog-js/commit/8f75dae39ae2938624ca49e778915a92f2491556)]:
  - posthog-js@1.342.1
  - @posthog/core@1.20.1
  - posthog-node@5.24.11

## 1.5.31

### Patch Changes

- Updated dependencies [[`19d59ea`](https://github.com/PostHog/posthog-js/commit/19d59ea40a909a5018605ab04ee7598f1d1611b2)]:
  - posthog-js@1.342.0

## 1.5.30

### Patch Changes

- Updated dependencies [[`b68e991`](https://github.com/PostHog/posthog-js/commit/b68e99105b3135f619e098a042d9a91c7c9ef8cf)]:
  - posthog-js@1.341.2

## 1.5.29

### Patch Changes

- Updated dependencies [[`23292d4`](https://github.com/PostHog/posthog-js/commit/23292d4cfbb589908dd6a64b1472b1d6ac2e6c1c)]:
  - posthog-js@1.341.1

## 1.5.28

### Patch Changes

- Updated dependencies [[`d7b37f7`](https://github.com/PostHog/posthog-js/commit/d7b37f7d5140955da5adb11b6a6d4317a676bcc7)]:
  - posthog-js@1.341.0

## 1.5.27

### Patch Changes

- Updated dependencies [[`2b2725e`](https://github.com/PostHog/posthog-js/commit/2b2725efc24416cc659ea963d4a121c0c8666db7), [`bb62809`](https://github.com/PostHog/posthog-js/commit/bb62809917845685ae7e2e6d5adad6be5528356e)]:
  - posthog-js@1.340.0
  - @posthog/core@1.20.0
  - posthog-node@5.24.10

## 1.5.26

### Patch Changes

- Updated dependencies [[`af665cc`](https://github.com/PostHog/posthog-js/commit/af665cc98b2fe2f59bdc5226bcf616b0a5bd0f25)]:
  - posthog-js@1.339.1

## 1.5.25

### Patch Changes

- Updated dependencies [[`b3ec434`](https://github.com/PostHog/posthog-js/commit/b3ec4346e77917121c4fe7bfd966d09850df00f6), [`5420f4d`](https://github.com/PostHog/posthog-js/commit/5420f4d5efb35e38d54df8dc0ec0c479f9e80eba)]:
  - posthog-js@1.339.0

## 1.5.24

### Patch Changes

- Updated dependencies [[`3105ff6`](https://github.com/PostHog/posthog-js/commit/3105ff6d0783c77ed75b1eb1be33617d836fd43f)]:
  - posthog-js@1.338.1

## 1.5.23

### Patch Changes

- Updated dependencies [[`5ccf27e`](https://github.com/PostHog/posthog-js/commit/5ccf27e1eb37f349c0f9602830df65a7cd3d02a4)]:
  - posthog-js@1.338.0

## 1.5.22

### Patch Changes

- Updated dependencies [[`c99e5fe`](https://github.com/PostHog/posthog-js/commit/c99e5feb043870357c8f722eb52542327c3f472b)]:
  - @posthog/core@1.19.0
  - posthog-js@1.337.1
  - posthog-node@5.24.9

## 1.5.21

### Patch Changes

- Updated dependencies [[`7768010`](https://github.com/PostHog/posthog-js/commit/77680105f1e8baf5ed1934d423494793d11ff01a), [`4a1af3b`](https://github.com/PostHog/posthog-js/commit/4a1af3bcdc659127fbdab43dbfe887096bfd9c8d), [`9bd4dbc`](https://github.com/PostHog/posthog-js/commit/9bd4dbc89017b009cdbdc6ac21456b1f2bc590f4)]:
  - posthog-js@1.337.0
  - @posthog/core@1.18.0
  - posthog-node@5.24.8

## 1.5.20

### Patch Changes

- Updated dependencies [[`727536c`](https://github.com/PostHog/posthog-js/commit/727536cf5f1ab5a8d21fa9d4e2e6b13efc851fca)]:
  - @posthog/core@1.17.0
  - posthog-js@1.336.4
  - posthog-node@5.24.7

## 1.5.19

### Patch Changes

- Updated dependencies [[`cbe84c1`](https://github.com/PostHog/posthog-js/commit/cbe84c1ea8b6dd398569ed401139e9698e08fd64)]:
  - @posthog/core@1.16.0
  - posthog-js@1.336.3
  - posthog-node@5.24.6

## 1.5.18

### Patch Changes

- Updated dependencies [[`2ed9623`](https://github.com/PostHog/posthog-js/commit/2ed9623261d93dbcd89981151c3bee6e55903fa0), [`2b32a60`](https://github.com/PostHog/posthog-js/commit/2b32a60721498936c8092c8bbf75297878140217), [`c1aa45c`](https://github.com/PostHog/posthog-js/commit/c1aa45ca4e4b4907974b14dc5e9aa388225347bb)]:
  - posthog-js@1.336.2

## 1.5.17

### Patch Changes

- Updated dependencies [[`25f4173`](https://github.com/PostHog/posthog-js/commit/25f4173e01fd026cb71f036ce2bfb7caa6cb637d)]:
  - posthog-node@5.24.5

## 1.5.16

### Patch Changes

- Updated dependencies [[`8c0c495`](https://github.com/PostHog/posthog-js/commit/8c0c495caaf4cd7f950cbc77fdfc1df499772008)]:
  - @posthog/core@1.15.0
  - posthog-js@1.336.1
  - posthog-node@5.24.4

## 1.5.15

### Patch Changes

- Updated dependencies [[`228930a`](https://github.com/PostHog/posthog-js/commit/228930a48b35f67cf12fc8dc155f431ff97b9f05)]:
  - posthog-js@1.336.0

## 1.5.14

### Patch Changes

- Updated dependencies [[`b5c1981`](https://github.com/PostHog/posthog-js/commit/b5c198143ba6befe200054680365ec9d9ccc3fbe)]:
  - posthog-js@1.335.5

## 1.5.13

### Patch Changes

- Updated dependencies [[`f81d065`](https://github.com/PostHog/posthog-js/commit/f81d065aef7eacf568dea612dd2676331bd8d5c0), [`724587d`](https://github.com/PostHog/posthog-js/commit/724587d6fd0a852f17b78d3912e43c6628dd13d9), [`f51560c`](https://github.com/PostHog/posthog-js/commit/f51560caf78386cef5278f7cf0e9f253b2ec0e50)]:
  - posthog-js@1.335.4
  - @posthog/core@1.14.1
  - posthog-node@5.24.3

## 1.5.12

### Patch Changes

- Updated dependencies [[`3f26f7f`](https://github.com/PostHog/posthog-js/commit/3f26f7fcfbcc549473310cb81243bf641d8a3753)]:
  - posthog-js@1.335.3

## 1.5.11

### Patch Changes

- Updated dependencies [[`592a5d7`](https://github.com/PostHog/posthog-js/commit/592a5d788760c54744fb2b8ce71c8301c110e4a6)]:
  - posthog-js@1.335.2

## 1.5.10

### Patch Changes

- Updated dependencies [[`933c763`](https://github.com/PostHog/posthog-js/commit/933c7639ae30390ca562a0891d59649711b53522)]:
  - @posthog/core@1.14.0
  - posthog-js@1.335.1
  - posthog-node@5.24.2

## 1.5.9

### Patch Changes

- Updated dependencies [[`b586b6b`](https://github.com/PostHog/posthog-js/commit/b586b6bdd8d77f1b6805b987233d50784d7a6084), [`c8d3fbe`](https://github.com/PostHog/posthog-js/commit/c8d3fbe5e3a4944596d7a34086484affd94d7329)]:
  - posthog-js@1.335.0

## 1.5.8

### Patch Changes

- Updated dependencies [[`d38842d`](https://github.com/PostHog/posthog-js/commit/d38842d0337fad8ea78ee6dfea375d2045608049)]:
  - posthog-js@1.334.1

## 1.5.7

### Patch Changes

- Updated dependencies [[`f8c17bc`](https://github.com/PostHog/posthog-js/commit/f8c17bca4846ea8d0a479169548af40c6f28075e), [`8543f0f`](https://github.com/PostHog/posthog-js/commit/8543f0fc30651cbee6cec6563b860ec840f9c890)]:
  - posthog-js@1.334.0

## 1.5.6

### Patch Changes

- Updated dependencies [[`994206d`](https://github.com/PostHog/posthog-js/commit/994206d4ceac218061ef35eec744a0698fb0afed)]:
  - posthog-js@1.333.0

## 1.5.5

### Patch Changes

- Updated dependencies [[`8a5a3d5`](https://github.com/PostHog/posthog-js/commit/8a5a3d5693facda62b90b66dead338f7dca19705)]:
  - posthog-js@1.332.0
  - @posthog/core@1.13.0
  - posthog-node@5.24.1

## 1.5.4

### Patch Changes

- Updated dependencies [[`cbab5d2`](https://github.com/PostHog/posthog-js/commit/cbab5d2585b284b1adace8307a8acdb080501227), [`d9eaf41`](https://github.com/PostHog/posthog-js/commit/d9eaf413bea479af86d6418f45a58ee1df2a8fe0)]:
  - posthog-js@1.331.3

## 1.5.3

### Patch Changes

- Updated dependencies [[`6442f5d`](https://github.com/PostHog/posthog-js/commit/6442f5d6cd8ae097c07584f102bc6001948dce59)]:
  - posthog-js@1.331.2

## 1.5.2

### Patch Changes

- Updated dependencies [[`b7fa003`](https://github.com/PostHog/posthog-js/commit/b7fa003ef6ef74bdf4666be0748d89a5a6169054), [`f0cbc0d`](https://github.com/PostHog/posthog-js/commit/f0cbc0d8e4e5efc27d9595676e886d6d3d3892f4)]:
  - @posthog/core@1.12.0
  - posthog-node@5.24.0
  - posthog-js@1.331.1

## 1.5.1

### Patch Changes

- Updated dependencies [[`23770e9`](https://github.com/PostHog/posthog-js/commit/23770e9e2eed1aca5c2bc7a34a6d64dc115b0d11)]:
  - @posthog/core@1.11.0
  - posthog-node@5.23.0
  - posthog-js@1.331.0

## 1.5.0

### Minor Changes

- [#2930](https://github.com/PostHog/posthog-js/pull/2930) [`c9b773a`](https://github.com/PostHog/posthog-js/commit/c9b773aefd25fcc81a60dff02348e8e724b87565) Thanks [@marandaneto](https://github.com/marandaneto)! - chore: Bump node min. ^20.20.0 || >=22.22.0 due to https://nodejs.org/en/blog/vulnerability/january-2026-dos-mitigation-async-hooks
  (2026-01-19)

### Patch Changes

- Updated dependencies [[`c9b773a`](https://github.com/PostHog/posthog-js/commit/c9b773aefd25fcc81a60dff02348e8e724b87565)]:
  - posthog-node@5.22.0

## 1.4.35

### Patch Changes

- Updated dependencies [[`6695383`](https://github.com/PostHog/posthog-js/commit/669538338970f4de22fe8c694db4cc880ba92ba9)]:
  - posthog-js@1.330.0

## 1.4.34

### Patch Changes

- Updated dependencies [[`3676972`](https://github.com/PostHog/posthog-js/commit/3676972e7ddd75496ac17d9528508d97269c4e8a), [`da78b8c`](https://github.com/PostHog/posthog-js/commit/da78b8c7e2fd7ecb9f16703a0e19582572b7ffbd), [`099ee0c`](https://github.com/PostHog/posthog-js/commit/099ee0c3e4babc632abf52ecdc1df700c6087566)]:
  - posthog-js@1.329.0
  - posthog-node@5.21.2

## 1.4.33

### Patch Changes

- Updated dependencies [[`ce4566d`](https://github.com/PostHog/posthog-js/commit/ce4566d9107c7fd7d802274c1b8ccf477b8ccd0d)]:
  - posthog-js@1.328.0

## 1.4.32

### Patch Changes

- Updated dependencies [[`b8b7f90`](https://github.com/PostHog/posthog-js/commit/b8b7f9058cba58b2ff2eb76ab49776304dabef1c)]:
  - posthog-js@1.327.0

## 1.4.31

### Patch Changes

- Updated dependencies [[`d37e570`](https://github.com/PostHog/posthog-js/commit/d37e5709863e869825df57d0854588140c4294b2)]:
  - posthog-js@1.326.0
  - @posthog/core@1.10.0
  - posthog-node@5.21.1

## 1.4.30

### Patch Changes

- Updated dependencies [[`262cb4b`](https://github.com/PostHog/posthog-js/commit/262cb4b6ef5c62aad4e2ef047f5349b6220fd2f9)]:
  - posthog-js@1.325.0

## 1.4.29

### Patch Changes

- Updated dependencies [[`4785cc4`](https://github.com/PostHog/posthog-js/commit/4785cc40fd8de6a49d31143abee826b786964ce4)]:
  - posthog-js@1.324.1

## 1.4.28

### Patch Changes

- Updated dependencies [[`665d84f`](https://github.com/PostHog/posthog-js/commit/665d84f15bde57d1e255103c740b421a73c16468), [`b9efc01`](https://github.com/PostHog/posthog-js/commit/b9efc019df59329f7a146a8e61974fb444ef774f)]:
  - posthog-js@1.324.0

## 1.4.27

### Patch Changes

- Updated dependencies [[`584657a`](https://github.com/PostHog/posthog-js/commit/584657a0686c80c439261a1a90bb69fe45e873d0)]:
  - posthog-js@1.323.0

## 1.4.26

### Patch Changes

- Updated dependencies [[`b9fb2e2`](https://github.com/PostHog/posthog-js/commit/b9fb2e2364b1f8c04689d6fb6635bd81a3caa8eb)]:
  - posthog-js@1.322.0

## 1.4.25

### Patch Changes

- Updated dependencies [[`f56a875`](https://github.com/PostHog/posthog-js/commit/f56a875fd11dab296ad3c35f292192137579f22a), [`037ccb5`](https://github.com/PostHog/posthog-js/commit/037ccb509fbf922171623888e9b9594bc01d69e9)]:
  - posthog-js@1.321.3

## 1.4.24

### Patch Changes

- Updated dependencies [[`8eff3c0`](https://github.com/PostHog/posthog-js/commit/8eff3c0cf9b89f1bce37768dbd26665eab7235f3)]:
  - posthog-js@1.321.2

## 1.4.23

### Patch Changes

- Updated dependencies [[`640fcdd`](https://github.com/PostHog/posthog-js/commit/640fcdd2dd7f412630190aa6fdecc4418246a87e)]:
  - posthog-node@5.21.0

## 1.4.22

### Patch Changes

- Updated dependencies [[`54b064e`](https://github.com/PostHog/posthog-js/commit/54b064e1f92d1d12cca7ab997fe4b11a9d52a081)]:
  - posthog-js@1.321.1

## 1.4.21

### Patch Changes

- Updated dependencies [[`9ba650d`](https://github.com/PostHog/posthog-js/commit/9ba650d8fc632c64c4f88813a1b82b21ef5c1556)]:
  - posthog-js@1.321.0

## 1.4.20

### Patch Changes

- Updated dependencies [[`7662025`](https://github.com/PostHog/posthog-js/commit/76620251e0bb92eb362c4739c67b5b176c417d5e)]:
  - posthog-js@1.320.0

## 1.4.19

### Patch Changes

- Updated dependencies [[`f64ebef`](https://github.com/PostHog/posthog-js/commit/f64ebefe51b39d3c883f536624cc4b680fd2ba87)]:
  - posthog-js@1.319.2

## 1.4.18

### Patch Changes

- Updated dependencies [[`c17b44a`](https://github.com/PostHog/posthog-js/commit/c17b44ac1129d6f5581174a1d95b8be113f81e93)]:
  - posthog-js@1.319.1

## 1.4.17

### Patch Changes

- Updated dependencies [[`8195c0c`](https://github.com/PostHog/posthog-js/commit/8195c0c5d74d0c4994289cdb7ebe73b4f74b20b4), [`ec5b64b`](https://github.com/PostHog/posthog-js/commit/ec5b64b2f837742c448cc9d8eb80763d3dc91655)]:
  - posthog-js@1.319.0

## 1.4.16

### Patch Changes

- Updated dependencies [[`4f73495`](https://github.com/PostHog/posthog-js/commit/4f7349535a39b0bb1c46b5a319a28f3f691cf511)]:
  - posthog-js@1.318.2

## 1.4.15

### Patch Changes

- Updated dependencies [[`9337928`](https://github.com/PostHog/posthog-js/commit/9337928f8435dba9026c4281e58616bf5cb1dfad)]:
  - posthog-js@1.318.1

## 1.4.14

### Patch Changes

- Updated dependencies [[`b703cbb`](https://github.com/PostHog/posthog-js/commit/b703cbbf2210d622b69492802f611877c04b2e4d)]:
  - posthog-js@1.318.0

## 1.4.13

### Patch Changes

- Updated dependencies [[`a50645a`](https://github.com/PostHog/posthog-js/commit/a50645a4e8e322b08581438d88300a3db5640a23)]:
  - posthog-js@1.317.1

## 1.4.12

### Patch Changes

- Updated dependencies [[`a2182ee`](https://github.com/PostHog/posthog-js/commit/a2182eeb39fa4123f7009ede74be623f6114f02d), [`3390186`](https://github.com/PostHog/posthog-js/commit/339018635aa38d7792217169fee3723850263c07)]:
  - posthog-js@1.317.0

## 1.4.11

### Patch Changes

- Updated dependencies [[`5ce7252`](https://github.com/PostHog/posthog-js/commit/5ce7252dc97d231e9a4d4b9a1e814dc69792ab96)]:
  - posthog-js@1.316.1

## 1.4.10

### Patch Changes

- Updated dependencies [[`d4bf005`](https://github.com/PostHog/posthog-js/commit/d4bf005048473861632ca422b0a2e5e708151276), [`fba9fb2`](https://github.com/PostHog/posthog-js/commit/fba9fb2ea4be2ea396730741b4718b4a2c80d026), [`c1ed63b`](https://github.com/PostHog/posthog-js/commit/c1ed63b0f03380a5e4bb2463491b3f767f64a514)]:
  - posthog-js@1.316.0
  - posthog-node@5.20.0
  - @posthog/core@1.9.1

## 1.4.9

### Patch Changes

- Updated dependencies [[`579cd53`](https://github.com/PostHog/posthog-js/commit/579cd53fc282f9a5dbd15255e08901355df4070e)]:
  - posthog-js@1.315.1

## 1.4.8

### Patch Changes

- Updated dependencies [[`8ddf472`](https://github.com/PostHog/posthog-js/commit/8ddf472ae952e7c1a402f10b9565a17176255d8d), [`83b03fe`](https://github.com/PostHog/posthog-js/commit/83b03feb885d5d7def9afee6b1b915548bcf5278)]:
  - posthog-js@1.315.0

## 1.4.7

### Patch Changes

- Updated dependencies [[`d50ffaa`](https://github.com/PostHog/posthog-js/commit/d50ffaa5a1b321249f280271c22d2925d9b2c562), [`add0648`](https://github.com/PostHog/posthog-js/commit/add0648f9059438c60999217355c774b2b491aaa), [`84e4140`](https://github.com/PostHog/posthog-js/commit/84e4140a1cdb10a10eb4fc13ded9392d7fd8836b)]:
  - posthog-js@1.314.0
  - posthog-node@5.19.0

## 1.4.6

### Patch Changes

- Updated dependencies [[`f050f6c`](https://github.com/PostHog/posthog-js/commit/f050f6c0175b80a0b143b0c02e18ea77a4e4f605)]:
  - posthog-js@1.313.0

## 1.4.5

### Patch Changes

- Updated dependencies [[`548b466`](https://github.com/PostHog/posthog-js/commit/548b466d8786685f0ae21f42b4b5842414bb68f2)]:
  - posthog-js@1.312.0

## 1.4.4

### Patch Changes

- Updated dependencies [[`5a4a8e2`](https://github.com/PostHog/posthog-js/commit/5a4a8e23eddb034f6a77e3cdccdd84db2c5d3a4a)]:
  - posthog-node@5.18.1

## 1.4.3

### Patch Changes

- Updated dependencies [[`4b7443c`](https://github.com/PostHog/posthog-js/commit/4b7443c10e93d4647c84751e07500c416b140457)]:
  - posthog-js@1.311.0

## 1.4.2

### Patch Changes

- Updated dependencies [[`ad42eae`](https://github.com/PostHog/posthog-js/commit/ad42eaea16305719e93ea98e75b6ee39eff38f30), [`3da6a4c`](https://github.com/PostHog/posthog-js/commit/3da6a4c739530db69d185d064f9d784c73cf404e)]:
  - posthog-js@1.310.2

## 1.4.1

### Patch Changes

- Updated dependencies [[`8b1a39a`](https://github.com/PostHog/posthog-js/commit/8b1a39afc03bfe1117a7013c4f91326c7d355a14)]:
  - posthog-js@1.310.1

## 1.4.0

### Minor Changes

- [#2778](https://github.com/PostHog/posthog-js/pull/2778) [`a4d8fcf`](https://github.com/PostHog/posthog-js/commit/a4d8fcf05962968fac8277e0acca7677cf3c2ab7) Thanks [@dmarticus](https://github.com/dmarticus)! - Added feature flag composables to the Nuxt module
  (2025-12-22)

### Patch Changes

- [#2804](https://github.com/PostHog/posthog-js/pull/2804) [`5c2cea5`](https://github.com/PostHog/posthog-js/commit/5c2cea5afea46527120d6cf6ff37956ffb98ebef) Thanks [@hpouillot](https://github.com/hpouillot)! - add batchSize option for sourcemap upload control
  (2025-12-22)
- Updated dependencies [[`04065b9`](https://github.com/PostHog/posthog-js/commit/04065b9942da4545553859af5195587e5348bceb), [`6851061`](https://github.com/PostHog/posthog-js/commit/68510612c18fe6513b54dcf4545ca52196fc2dfd), [`f7372c8`](https://github.com/PostHog/posthog-js/commit/f7372c8eb62d46ef8fc72da1a394014be21b0108), [`96f42be`](https://github.com/PostHog/posthog-js/commit/96f42be6e1026862d1f64a914d8b180735cd3bfd), [`2c54d15`](https://github.com/PostHog/posthog-js/commit/2c54d1552c7d57359107ea8eb725353407a28f6e), [`b676b4d`](https://github.com/PostHog/posthog-js/commit/b676b4d7342c8c3b64960aa55630b2810366014e)]:
  - posthog-node@5.18.0
  - posthog-js@1.310.0
  - @posthog/core@1.9.0

## 1.3.25

### Patch Changes

- Updated dependencies [[`6b0aabf`](https://github.com/PostHog/posthog-js/commit/6b0aabff893e44d1710b7d122a68bf023f4e0bd5)]:
  - @posthog/core@1.8.1
  - posthog-js@1.309.1
  - posthog-node@5.17.4

## 1.3.24

### Patch Changes

- Updated dependencies [[`0163c71`](https://github.com/PostHog/posthog-js/commit/0163c714de1a42227fa3f947f239897d440caaa3), [`ee5e76d`](https://github.com/PostHog/posthog-js/commit/ee5e76d5170fe5ebbc022f3dda3b27811e14fff0)]:
  - posthog-js@1.309.0

## 1.3.23

### Patch Changes

- Updated dependencies [[`9871ee0`](https://github.com/PostHog/posthog-js/commit/9871ee0058f633465598fcba6fdd87bd44216b6d), [`72b8595`](https://github.com/PostHog/posthog-js/commit/72b8595a09e8606ee9201ce264b5c65e6b5b0c0d)]:
  - posthog-js@1.308.0

## 1.3.22

### Patch Changes

- Updated dependencies [[`2603a8d`](https://github.com/PostHog/posthog-js/commit/2603a8d6e1021cd8f84e8b61be77ce268435ebde)]:
  - @posthog/core@1.8.0
  - posthog-js@1.307.2
  - posthog-node@5.17.3

## 1.3.21

### Patch Changes

- Updated dependencies [[`3b7f30c`](https://github.com/PostHog/posthog-js/commit/3b7f30cfb5ea1ae743ca0e3471b33f7ba5ff1d0b)]:
  - posthog-js@1.307.1

## 1.3.20

### Patch Changes

- Updated dependencies [[`bb64696`](https://github.com/PostHog/posthog-js/commit/bb64696cc589f1b37e3fd864c10ee68bc0ee50a6)]:
  - posthog-js@1.307.0

## 1.3.19

### Patch Changes

- Updated dependencies [[`79184bd`](https://github.com/PostHog/posthog-js/commit/79184bdd385d7413718ba9b10f9a9d7a68fdc350)]:
  - posthog-js@1.306.2

## 1.3.18

### Patch Changes

- Updated dependencies [[`515c18f`](https://github.com/PostHog/posthog-js/commit/515c18fd32505cfe7afaa88f9950f0cdda2ecd8f)]:
  - posthog-js@1.306.1

## 1.3.17

### Patch Changes

- Updated dependencies [[`e97857c`](https://github.com/PostHog/posthog-js/commit/e97857cb62ce3d11e39de3fea734ba4d56a40298), [`90a0f14`](https://github.com/PostHog/posthog-js/commit/90a0f143e639b898fc698f247ec8e08ea3db9ddf)]:
  - posthog-js@1.306.0

## 1.3.16

### Patch Changes

- Updated dependencies [[`8496933`](https://github.com/PostHog/posthog-js/commit/849693303ef3527dd348c7c6e55c1f1780af13fe)]:
  - posthog-js@1.305.0

## 1.3.15

### Patch Changes

- Updated dependencies [[`ecd68fb`](https://github.com/PostHog/posthog-js/commit/ecd68fbfa37bb0b6c692665818e630b9c604eb17)]:
  - posthog-js@1.304.0

## 1.3.14

### Patch Changes

- Updated dependencies [[`3f9e3d2`](https://github.com/PostHog/posthog-js/commit/3f9e3d2730acbfc00f8d53efa4e2d72558527549)]:
  - posthog-js@1.303.1

## 1.3.13

### Patch Changes

- Updated dependencies [[`915da62`](https://github.com/PostHog/posthog-js/commit/915da624eca3368f2f0d8143d4973bff4f2c67ef)]:
  - posthog-js@1.303.0

## 1.3.12

### Patch Changes

- Updated dependencies [[`daeacdb`](https://github.com/PostHog/posthog-js/commit/daeacdb4ca39d4274e3dd51908562b9d83c74f96)]:
  - posthog-js@1.302.2

## 1.3.11

### Patch Changes

- Updated dependencies [[`0d2e26b`](https://github.com/PostHog/posthog-js/commit/0d2e26bcbb8c4ae67470fdfeb3bb53382aa30bd7)]:
  - posthog-js@1.302.1

## 1.3.10

### Patch Changes

- Updated dependencies [[`4458da7`](https://github.com/PostHog/posthog-js/commit/4458da7cafa64749059eea6e6a1ef056f64fea98)]:
  - posthog-js@1.302.0

## 1.3.9

### Patch Changes

- Updated dependencies [[`ca4436e`](https://github.com/PostHog/posthog-js/commit/ca4436ecdca2412b1d068bcd3d5fcaf60bd2b114)]:
  - posthog-node@5.17.2

## 1.3.8

### Patch Changes

- [#2690](https://github.com/PostHog/posthog-js/pull/2690) [`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4) Thanks [@robbie-c](https://github.com/robbie-c)! - Related to https://www.wiz.io/blog/critical-vulnerability-in-react-cve-2025-55182

  We didn't include any of the vulnerable deps in any of our packages, however we did have them as dev / test / example project dependencies.

  There was no way that any of these vulnerable packages were included in any of our published packages.

  We've now patched out those dependencies.

  Out of an abundance of caution, let's create a new release of all of our packages. (2025-12-04)

- Updated dependencies [[`e9c00fd`](https://github.com/PostHog/posthog-js/commit/e9c00fd451f6ee648ff40dcad538d38bfd5f3ff4)]:
  - posthog-js@1.301.2
  - @posthog/core@1.7.1
  - posthog-node@5.17.1

## 1.3.7

### Patch Changes

- Updated dependencies [[`2004d36`](https://github.com/PostHog/posthog-js/commit/2004d369854d1467ae01120340cfa475ea8c42d5)]:
  - posthog-js@1.301.1

## 1.3.6

### Patch Changes

- Updated dependencies [[`973bf70`](https://github.com/PostHog/posthog-js/commit/973bf70e4e9e9ea9dd4761c89c0ba8e1f212e941)]:
  - posthog-js@1.301.0

## 1.3.5

### Patch Changes

- Updated dependencies [[`a1dde5c`](https://github.com/PostHog/posthog-js/commit/a1dde5c443292f0c290ecad9042912e56101f82d)]:
  - posthog-node@5.17.0

## 1.3.4

### Patch Changes

- Updated dependencies [[`4487d6b`](https://github.com/PostHog/posthog-js/commit/4487d6b28e4f76696f13cea5d08dfceda3aa2cd9), [`0e67750`](https://github.com/PostHog/posthog-js/commit/0e6775030aa43d24588f2e6dbe624e8d8a1f6d7c), [`e1617d9`](https://github.com/PostHog/posthog-js/commit/e1617d91255b23dc39b1dcb15b05ae64c735d9d0)]:
  - posthog-js@1.300.0
  - @posthog/core@1.7.0
  - posthog-node@5.16.0

## 1.3.3

### Patch Changes

- Updated dependencies [[`2be0eb3`](https://github.com/PostHog/posthog-js/commit/2be0eb34da5c910230c08e2d88c1219ecb0d2556), [`ef589b6`](https://github.com/PostHog/posthog-js/commit/ef589b660d596a4a254b0f7f51e5125b50a7ac78), [`21365ff`](https://github.com/PostHog/posthog-js/commit/21365ff0db5d02f4e8b14e5ae81448c2b6526bc7), [`f9c4dba`](https://github.com/PostHog/posthog-js/commit/f9c4dbac52823bafab41b948c59db1ee20c5d16c), [`37e4f76`](https://github.com/PostHog/posthog-js/commit/37e4f7600355137285aa98758e530bc01d699d85), [`aaad806`](https://github.com/PostHog/posthog-js/commit/aaad8061cf90ee37728e6f9c42d41779d6f40902)]:
  - posthog-node@5.15.0
  - posthog-js@1.299.0

## 1.3.2

### Patch Changes

- Updated dependencies [[`922afaf`](https://github.com/PostHog/posthog-js/commit/922afaf977fccabc20fac873e16046ce4fdefda5)]:
  - posthog-node@5.14.1

## 1.3.1

### Patch Changes

- Updated dependencies [[`7782dd9`](https://github.com/PostHog/posthog-js/commit/7782dd97a7093582bf169bd1ad0aec3ed58e1556)]:
  - posthog-js@1.298.1

## 1.3.0

### Minor Changes

- [#2619](https://github.com/PostHog/posthog-js/pull/2619) [`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86) Thanks [@hpouillot](https://github.com/hpouillot)! - package deprecation
  (2025-11-24)

### Patch Changes

- Updated dependencies [[`86dab38`](https://github.com/PostHog/posthog-js/commit/86dab38e49eeac9819b1ab5f7f0c8b5df88d9f86)]:
  - posthog-js@1.298.0
  - @posthog/core@1.6.0
  - posthog-node@5.14.0

## 1.2.9

### Patch Changes

- [#2618](https://github.com/PostHog/posthog-js/pull/2618) [`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe) Thanks [@marandaneto](https://github.com/marandaneto)! - last version was compromised
  (2025-11-24)
- Updated dependencies [[`3eed1a4`](https://github.com/PostHog/posthog-js/commit/3eed1a42a50bff310fde3a91308a0f091b39e3fe)]:
  - posthog-js@1.297.3
  - @posthog/core@1.5.6
  - posthog-node@5.13.3

## 1.2.8

### Patch Changes

- Updated dependencies [[`83f5d07`](https://github.com/PostHog/posthog-js/commit/83f5d07e4ae8c2ae5c6926858b6095ebbfaf319f)]:
  - @posthog/core@1.5.5
  - posthog-js@1.297.2
  - posthog-node@5.13.2

## 1.2.7

### Patch Changes

- Updated dependencies [[`c242702`](https://github.com/PostHog/posthog-js/commit/c2427029d75cba71b78e9822f18f5e73f7442288)]:
  - @posthog/core@1.5.4
  - posthog-js@1.297.1
  - posthog-node@5.13.1

## 1.2.6

### Patch Changes

- Updated dependencies [[`91f41ee`](https://github.com/PostHog/posthog-js/commit/91f41ee39ce1973ed3094e12f279c126b55414b3), [`8acd88f`](https://github.com/PostHog/posthog-js/commit/8acd88f1b71d2c7e1222c43dd121abce78ef2bab), [`8972000`](https://github.com/PostHog/posthog-js/commit/89720003c495d7813c3117da42a3e2f73cc92d96)]:
  - posthog-js@1.297.0
  - @posthog/core@1.5.3
  - posthog-node@5.13.0

## 1.2.5

### Patch Changes

- Updated dependencies [[`ab85422`](https://github.com/PostHog/posthog-js/commit/ab85422d2bc0c92658f49faad1f4d938f0282d8b)]:
  - posthog-js@1.296.1

## 1.2.4

### Patch Changes

- Updated dependencies [[`17d12f5`](https://github.com/PostHog/posthog-js/commit/17d12f5dd076b46a732c2667a2a42429f8c77120)]:
  - posthog-js@1.296.0

## 1.2.3

### Patch Changes

- Updated dependencies [[`4ad3678`](https://github.com/PostHog/posthog-js/commit/4ad3678b8ab575923fe703bd4066f2ca8be4de98)]:
  - posthog-node@5.12.0

## 1.2.2

### Patch Changes

- Updated dependencies [[`ab6cc9e`](https://github.com/PostHog/posthog-js/commit/ab6cc9e7c7edd876f4ab005b964a75a808545ce0)]:
  - posthog-js@1.295.0

## 1.2.1

### Patch Changes

- Updated dependencies [[`f9260de`](https://github.com/PostHog/posthog-js/commit/f9260de5a66f6df6b32761d31cb2d0224ba2eedf)]:
  - posthog-js@1.294.0

## 1.2.0

### Minor Changes

- [#2560](https://github.com/PostHog/posthog-js/pull/2560) [`905f748`](https://github.com/PostHog/posthog-js/commit/905f748bc0d429fc497a9ca08f411c8d8b4c5fa2) Thanks [@geferon](https://github.com/geferon)! - added name to nuxt client plugin

### Patch Changes

- Updated dependencies [[`f2426db`](https://github.com/PostHog/posthog-js/commit/f2426dbd3dca3ac5ffc1934553b4bcff76af0d77), [`de80a41`](https://github.com/PostHog/posthog-js/commit/de80a419a49cb26ee21147bc2241d3c0fec67909)]:
  - posthog-js@1.293.0

## 1.1.5

### Patch Changes

- Updated dependencies [[`7c16ff7`](https://github.com/PostHog/posthog-js/commit/7c16ff7f3d7d8152ffbdde6839fee6fc513a8c55)]:
  - posthog-js@1.292.0

## 1.1.4

### Patch Changes

- Updated dependencies [[`c8c7de2`](https://github.com/PostHog/posthog-js/commit/c8c7de247eae0a688c6eca49d364b89243b2bac8)]:
  - posthog-js@1.291.0

## 1.1.3

### Patch Changes

- [#2563](https://github.com/PostHog/posthog-js/pull/2563) [`4d833a0`](https://github.com/PostHog/posthog-js/commit/4d833a036c05bb0afc1dadfa80f12c302e21a454) Thanks [@hpouillot](https://github.com/hpouillot)! - fix output directory when using presets

## 1.1.2

### Patch Changes

- Updated dependencies [[`8a2b790`](https://github.com/PostHog/posthog-js/commit/8a2b790a61611c54e5e84a2954ae19d89d754afc)]:
  - posthog-js@1.290.0

## 1.1.1

### Patch Changes

- Updated dependencies [[`10be1b0`](https://github.com/PostHog/posthog-js/commit/10be1b071ab30da45749b91cfdeff913912e7bbb)]:
  - posthog-js@1.289.0

## 1.1.0

### Minor Changes

- [#2552](https://github.com/PostHog/posthog-js/pull/2552) [`87f9604`](https://github.com/PostHog/posthog-js/commit/87f96047739e67b847fe22137b97fc57f405b8d9) Thanks [@hpouillot](https://github.com/hpouillot)! - expose cliBinaryPath and logLevel options

### Patch Changes

- Updated dependencies [[`87f9604`](https://github.com/PostHog/posthog-js/commit/87f96047739e67b847fe22137b97fc57f405b8d9)]:
  - @posthog/core@1.5.2
  - posthog-js@1.288.1
  - posthog-node@5.11.2

## 1.0.3

### Patch Changes

- Updated dependencies [[`392b190`](https://github.com/PostHog/posthog-js/commit/392b19061bcee86926d165ce3cd7742df1c474d5)]:
  - posthog-js@1.288.0

## 1.0.2

### Patch Changes

- Updated dependencies [[`ec65577`](https://github.com/PostHog/posthog-js/commit/ec6557796219502c8d6a04fc5943721dafef140b)]:
  - posthog-js@1.287.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`cd8bcd7`](https://github.com/PostHog/posthog-js/commit/cd8bcd79e4e41e51bcf9b40890708207ac927e72)]:
  - posthog-js@1.286.0

## 1.0.0

### Major Changes

- [#2544](https://github.com/PostHog/posthog-js/pull/2544) [`e64445b`](https://github.com/PostHog/posthog-js/commit/e64445bb1d0f5fbc81ab2b829c88d307c79f668f) Thanks [@hpouillot](https://github.com/hpouillot)! - use provided build dir to inject sourcemaps

### Patch Changes

- Updated dependencies [[`d8d98c9`](https://github.com/PostHog/posthog-js/commit/d8d98c95f24b612110dbf52d228c0c3bd248cd58)]:
  - @posthog/core@1.5.1
  - posthog-js@1.285.2
  - posthog-node@5.11.1

## 0.0.27

### Patch Changes

- Updated dependencies [[`c26a12c`](https://github.com/PostHog/posthog-js/commit/c26a12cc55932ff5a014c57a01a25c06715a24a1)]:
  - posthog-js@1.285.1

## 0.0.26

### Patch Changes

- Updated dependencies [[`e95a9d5`](https://github.com/PostHog/posthog-js/commit/e95a9d5075891861982e69ddcf09f1d6241ae088)]:
  - posthog-js@1.285.0

## 0.0.25

### Patch Changes

- Updated dependencies [[`882d823`](https://github.com/PostHog/posthog-js/commit/882d823ca7bf9b31aa5bdcb0512d9109096bcba7)]:
  - posthog-js@1.284.0

## 0.0.24

### Patch Changes

- Updated dependencies [[`068d55e`](https://github.com/PostHog/posthog-js/commit/068d55ed4193e82729cd34b42d9e433f85b6e606)]:
  - posthog-js@1.283.0
  - @posthog/core@1.5.0
  - posthog-node@5.11.0

## 0.0.23

### Patch Changes

- Updated dependencies [[`46e3ca6`](https://github.com/PostHog/posthog-js/commit/46e3ca600ca478db1b319b36695dea090aa60f98), [`46e3ca6`](https://github.com/PostHog/posthog-js/commit/46e3ca600ca478db1b319b36695dea090aa60f98)]:
  - posthog-js@1.282.0

## 0.0.22

### Patch Changes

- Updated dependencies [[`71ae0d2`](https://github.com/PostHog/posthog-js/commit/71ae0d2a55cbf69a2b60ac3ee29906f379408898), [`751b440`](https://github.com/PostHog/posthog-js/commit/751b44040c4c0c55a19df2ad0e5f215943620e51)]:
  - posthog-js@1.281.0
  - @posthog/core@1.4.0
  - posthog-node@5.10.4

## 0.0.21

### Patch Changes

- Updated dependencies [[`2b13291`](https://github.com/PostHog/posthog-js/commit/2b13291db4098f076e209caae71019ab10861956), [`130c9e0`](https://github.com/PostHog/posthog-js/commit/130c9e0677dbce372986e72fca65075c4a4d78de), [`d7dced1`](https://github.com/PostHog/posthog-js/commit/d7dced1772e9b2954a250c3ace8a21e74a4e8668)]:
  - posthog-js@1.280.1

## 0.0.20

### Patch Changes

- Updated dependencies [[`5c14af2`](https://github.com/PostHog/posthog-js/commit/5c14af20818f8639dbe127de0ef7fddca06ed86b)]:
  - posthog-js@1.280.0

## 0.0.19

### Patch Changes

- [#2474](https://github.com/PostHog/posthog-js/pull/2474) [`5c89f78`](https://github.com/PostHog/posthog-js/commit/5c89f7828a39963b0fee23d0d9b8381bd87b0bf4) Thanks [@oliverb123](https://github.com/oliverb123)! - Bumps to depending on latest posthog-cli version, includes critical fix for sourcemap processing bug

## 0.0.18

### Patch Changes

- Updated dependencies [[`04ba023`](https://github.com/PostHog/posthog-js/commit/04ba0230785ea118fe5016057b97813d1fa76d11)]:
  - posthog-js@1.279.3

## 0.0.17

### Patch Changes

- Updated dependencies [[`e0a6fe0`](https://github.com/PostHog/posthog-js/commit/e0a6fe013b5a1e92a6e7685f35f715199b716b34)]:
  - @posthog/core@1.3.1
  - posthog-js@1.279.2
  - posthog-node@5.10.3

## 0.0.16

### Patch Changes

- Updated dependencies [[`b161bb3`](https://github.com/PostHog/posthog-js/commit/b161bb3258b6dae879f76fd828a438ff6c07797f)]:
  - posthog-js@1.279.1

## 0.0.15

### Patch Changes

- Updated dependencies [[`a581328`](https://github.com/PostHog/posthog-js/commit/a581328156d6ee50804cd740aa84c05d4e9c1f22)]:
  - posthog-node@5.10.2

## 0.0.14

### Patch Changes

- Updated dependencies [[`3075888`](https://github.com/PostHog/posthog-js/commit/3075888be97e03b0485d2596f9fad2bd2ba7e192)]:
  - posthog-js@1.279.0

## 0.0.13

### Patch Changes

- Updated dependencies [[`b0f1390`](https://github.com/PostHog/posthog-js/commit/b0f1390d66c46c7abd308ffd88397d0ece7d5f82)]:
  - posthog-js@1.278.0

## 0.0.12

### Patch Changes

- Updated dependencies [[`1721aba`](https://github.com/PostHog/posthog-js/commit/1721aba7e30d1f4a3f5a3f9c1ce35af5af0a4583)]:
  - posthog-node@5.10.1

## 0.0.11

### Patch Changes

- Updated dependencies [[`52da336`](https://github.com/PostHog/posthog-js/commit/52da3364ace5b879e1a7c64c8970ffb6fab439b6)]:
  - posthog-js@1.277.0

## 0.0.10

### Patch Changes

- [#2456](https://github.com/PostHog/posthog-js/pull/2456) [`450c39e`](https://github.com/PostHog/posthog-js/commit/450c39e39998fad54cf568635c70fb1f08d39c81) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - fix nuxt build process hang

## 0.0.9

### Patch Changes

- [#2448](https://github.com/PostHog/posthog-js/pull/2448) [`5b17b10`](https://github.com/PostHog/posthog-js/commit/5b17b1078130200a1e1bb89089d08cdf3ad255c5) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - use new cli (v0.5.1)

## 0.0.8

### Patch Changes

- [#2450](https://github.com/PostHog/posthog-js/pull/2450) [`4ef7051`](https://github.com/PostHog/posthog-js/commit/4ef7051bc1d29a4013227f910b6a060969486136) Thanks [@daibhin](https://github.com/daibhin)! - bump the @posthog/cli version

## 0.0.7

### Patch Changes

- Updated dependencies [[`d50899e`](https://github.com/PostHog/posthog-js/commit/d50899e9e86cd0ad6a43b3f6e840ee9638394992)]:
  - posthog-js@1.276.0

## 0.0.6

### Patch Changes

- Updated dependencies [[`10b3d23`](https://github.com/PostHog/posthog-js/commit/10b3d232b3c6ce38de5500654e6f8aa3e80c280a)]:
  - posthog-js@1.275.3

## 0.0.5

### Patch Changes

- Updated dependencies [[`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa), [`daf919b`](https://github.com/PostHog/posthog-js/commit/daf919be225527ee4ad026d806dec195b75e44aa), [`7d45a7a`](https://github.com/PostHog/posthog-js/commit/7d45a7a52c44ba768913d66a4c4363d107042682)]:
  - @posthog/core@1.3.0
  - posthog-node@5.10.0
  - posthog-js@1.275.2

## 0.0.4

### Patch Changes

- Updated dependencies [[`4e15fda`](https://github.com/PostHog/posthog-js/commit/4e15fdada76201eaceb407c3260a8fef025c87d0)]:
  - posthog-js@1.275.1

## 0.0.3

### Patch Changes

- Updated dependencies [[`ae941c2`](https://github.com/PostHog/posthog-js/commit/ae941c27673e50d01cecdbf55364cffa894379c4)]:
  - posthog-js@1.275.0

## 0.0.2

### Patch Changes

- [#2372](https://github.com/PostHog/posthog-js/pull/2372) [`30ac39d`](https://github.com/PostHog/posthog-js/commit/30ac39d39b6cbcd6d07975537a47b98855c744c7) Thanks [@ablaszkiewicz](https://github.com/ablaszkiewicz)! - add posthog nuxt package
