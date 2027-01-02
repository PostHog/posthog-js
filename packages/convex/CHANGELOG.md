# @posthog/convex

## 3.1.1

### Patch Changes

- [#6406](https://github.com/PostHog/posthog-js/pull/6406) [`9f4d5e8`](https://github.com/PostHog/posthog-js/commit/9f4d5e8aaf0fadcab8a6347ba5da581834628388) Thanks [@taranjotbuilds](https://github.com/taranjotbuilds)! - Local flag evaluation now applies the "not in" operator of a cohort condition. It was evaluated as "in" before. `negation` on a flag's own cohort conditions is now ignored, as in PostHog's `/flags` service. It still applies inside cohorts.
  (2026-12-29)
- Updated dependencies [[`a5ae2dd`](https://github.com/PostHog/posthog-js/commit/a5ae2dd57e75831a21c4661d5404af9c319aa2b7)]:
  - @posthog/core@1.74.7
  - posthog-node@6.13.6

## 3.1.0

### Minor Changes

- [#6233](https://github.com/PostHog/posthog-js/pull/6233) [`aab077a`](https://github.com/PostHog/posthog-js/commit/aab077ac4fb17349b33547b37ea7f76c36f705af) Thanks [@marandaneto](https://github.com/marandaneto)! - `POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` now defaults to 30 seconds and has a 5 second minimum: a lower or negative value is raised to 5, with a warning. Set it to `0` to turn off the automatic flag definition refresh loop, which logs a warning saying so. `reloadFeatureFlags()` still refreshes definitions on demand. A value that isn't an integer still logs a warning and falls back to the default.

  **Breaking changes:**
  - The default interval changed from 60 seconds to 30 seconds. Set `POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` to `60` to keep the old cadence.
  - `0` used to fall back to the 60 second default. It now turns automatic polling off.
  - A value from 1 to 4 used to poll at that interval, and a negative value fell back to the 60 second default. Both now poll every 5 seconds and log a warning. (2026-12-18)

### Patch Changes

- Updated dependencies [[`aab077a`](https://github.com/PostHog/posthog-js/commit/aab077ac4fb17349b33547b37ea7f76c36f705af)]:
  - posthog-node@6.12.0

## 3.0.0

### Major Changes

- [#6071](https://github.com/PostHog/posthog-js/pull/6071) [`211b144`](https://github.com/PostHog/posthog-js/commit/211b144a69d87dfbfb1c63959bcc597db6f24274) Thanks [@marandaneto](https://github.com/marandaneto)! - `@posthog/nuxt` and `@posthog/convex` now depend on posthog-node 6, which sends events through PostHog's v1 capture API. If you set the host (Nuxt `host`, Convex `POSTHOG_HOST`) to your own reverse proxy, the proxy must forward `/i/v1/analytics/events` and pass the `Authorization` header through before you upgrade. A proxy that only forwards `/batch/` drops every event without an error. Forward only the PostHog project token in `Authorization`, and strip any other value, such as session tokens your app adds to its own requests. See the posthog-node 6.0.0 migration guide for the `serverConfig` options and server client API that `@posthog/nuxt` exposes.

  `@posthog/nuxt` removes the deprecated `sourcemaps.envId`, `sourcemaps.version` and `sourcemaps.project` options. Use `projectId`, `releaseVersion` and `releaseName` instead. A build that still sets one of them fails before uploading anything.

  `@posthog/nuxt` exception autocapture reads `disableCaptureUrlHashes` (and still the deprecated `disable_capture_url_hashes`), and sends the `process_person_profile: false` event option so a registered option cannot turn on person processing. `@posthog/convex` keeps posthog-node 5's rules for event properties: it always labels its events `posthog-convex`, keeps GeoIP off unless the call passes `disableGeoip: false`, and lets explicit `groups` replace a `$groups` property. Its `identify` action now calls posthog-node's `identifyImmediate()`. Read the posthog-node 6.0.0 migration guide before you upgrade `@posthog/convex` too: PostHog now drops an event whose distinct ID or event name is over 200 UTF-8 bytes, where posthog-node 5 shortened the distinct ID and kept the event. Following posthog-node 6, `captureException` ignores exception properties the SDK owns, such as `$exception_list` and `$exception_level`, in `additionalProperties` or a `beforeSend` result. To keep sensitive details out of PostHog, remove them from the error before passing it to `captureException`.

  `@posthog/openfeature-node-provider` accepts `posthog-node` `^5.21.2 || ^6.0.0` as a peer dependency, so it no longer allows a future posthog-node 7. (2026-12-08)

## 2.4.1

### Patch Changes

- [#5996](https://github.com/PostHog/posthog-js/pull/5996) [`04aa59f`](https://github.com/PostHog/posthog-js/commit/04aa59f5129532b7681b0d1548e20cec5e151bff) Thanks [@andehen](https://github.com/andehen)! - Local flag evaluation leaves regex filters with nested repetition, such as `(a+)+`, or with more repetition than the flags service compiles, such as `\w{210}`, to the flags service instead of matching them locally.
  (2026-12-04)
- Updated dependencies [[`04aa59f`](https://github.com/PostHog/posthog-js/commit/04aa59f5129532b7681b0d1548e20cec5e151bff), [`942eaa4`](https://github.com/PostHog/posthog-js/commit/942eaa4e5e7e194e39eccd3695e2cccfe6e1e451)]:
  - @posthog/core@1.71.4
  - posthog-node@6.5.2

## 2.4.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

### Patch Changes

- Updated dependencies [[`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e)]:
  - posthog-node@6.5.0

## 2.3.0

### Minor Changes

- [#5911](https://github.com/PostHog/posthog-js/pull/5911) [`76be0f2`](https://github.com/PostHog/posthog-js/commit/76be0f23410ced8882d7cba90a2c51fdb99d308d) Thanks [@posthog](https://github.com/apps/posthog)! - Add an event-only component, `@posthog/convex/events-only/convex.config`, that registers no flag-refresh cron.
  (2026-12-03)

### Patch Changes

- Updated dependencies [[`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`42786b8`](https://github.com/PostHog/posthog-js/commit/42786b8b62ea4d5a44029ecd9d55fcef1f265252), [`dba0fad`](https://github.com/PostHog/posthog-js/commit/dba0fadd1cc53440d037b55ce0158b5d8b5f79a2), [`b194f6e`](https://github.com/PostHog/posthog-js/commit/b194f6ea78f24d3577e5631bc1049192f6379fe2)]:
  - posthog-node@6.4.0
  - @posthog/core@1.70.0

## 2.2.0

### Minor Changes

- [#5859](https://github.com/PostHog/posthog-js/pull/5859) [`be4704f`](https://github.com/PostHog/posthog-js/commit/be4704fc98f6512e197a47127c5bd65343136698) Thanks [@dustinbyrne](https://github.com/dustinbyrne)! - Make `POSTHOG_PROJECT_TOKEN` optional on the component and add a `disabled` option to `PostHog`.
  (2026-11-25)

## 2.1.9

### Patch Changes

- [#5626](https://github.com/PostHog/posthog-js/pull/5626) [`44e6251`](https://github.com/PostHog/posthog-js/commit/44e62517c5ff4089a6c316ca4796677a4072ba30) Thanks [@luantaraschi](https://github.com/luantaraschi)! - Relative date filters in local flag evaluation no longer roll past the end of a shorter month. `1m` on March 31 now resolves to February 28, matching the flags service.
  (2026-11-10)
- Updated dependencies [[`44e6251`](https://github.com/PostHog/posthog-js/commit/44e62517c5ff4089a6c316ca4796677a4072ba30)]:
  - @posthog/core@1.67.1
  - posthog-node@5.67.1

## 2.1.8

### Patch Changes

- [#5354](https://github.com/PostHog/posthog-js/pull/5354) [`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back instead of returning inconsistent local regex flag results for Unicode and advanced patterns.
  (2026-10-23)
- Updated dependencies [[`faacff0`](https://github.com/PostHog/posthog-js/commit/faacff022eb958e3c2180c6d9867f5568fdf4237), [`f827137`](https://github.com/PostHog/posthog-js/commit/f82713756db5bc351f6e2ac4e3653b4ba23e904d)]:
  - posthog-node@5.57.1
  - @posthog/core@1.60.1

## 2.1.7

### Patch Changes

- [#5350](https://github.com/PostHog/posthog-js/pull/5350) [`17260e5`](https://github.com/PostHog/posthog-js/commit/17260e501d6ae4b2fae17a2822c6a2f6d4addfe4) Thanks [@marandaneto](https://github.com/marandaneto)! - Fall back from local flag evaluation when a required property value is undefined.
  (2026-10-21)
- Updated dependencies [[`17260e5`](https://github.com/PostHog/posthog-js/commit/17260e501d6ae4b2fae17a2822c6a2f6d4addfe4)]:
  - @posthog/core@1.59.3
  - posthog-node@5.56.4

## 2.1.6

### Patch Changes

- [#5307](https://github.com/PostHog/posthog-js/pull/5307) [`189da75`](https://github.com/PostHog/posthog-js/commit/189da75c7a52b319843a13405c1343565f0d4e25) Thanks [@quotentiroler](https://github.com/quotentiroler)! - Local flag evaluation now matches a null property with string operators like the flags service, so negated operators such as `not_icontains` match instead of failing.
  (2026-10-21)
- Updated dependencies [[`189da75`](https://github.com/PostHog/posthog-js/commit/189da75c7a52b319843a13405c1343565f0d4e25)]:
  - @posthog/core@1.59.2
  - posthog-node@5.56.3

## 2.1.5

### Patch Changes

- [#4800](https://github.com/PostHog/posthog-js/pull/4800) [`aad7464`](https://github.com/PostHog/posthog-js/commit/aad7464894ef8ebd57e293929af9917caf9f4df7) Thanks [@marandaneto](https://github.com/marandaneto)! - Respect the definitions response's `property_matching_version` during local feature flag evaluation. Version 2 uses explicit boolean/string equality and per-member array matching, while missing or other versions retain service legacy matching (including empty-array truthiness). Preserve the version in Node definition caches and Convex persisted definitions, and propagate it through person, group, cohort and dependency evaluation without mixing snapshots during reloads. Existing numeric ambiguity fallback and SemVer parsing policies are unchanged.
  (2026-09-21)
- Updated dependencies [[`9cd8ebd`](https://github.com/PostHog/posthog-js/commit/9cd8ebd0ce025a36af999a5f3e8f7fe647f85431), [`aad7464`](https://github.com/PostHog/posthog-js/commit/aad7464894ef8ebd57e293929af9917caf9f4df7)]:
  - @posthog/core@1.55.1
  - posthog-node@5.52.5

## 2.1.4

### Patch Changes

- [#4661](https://github.com/PostHog/posthog-js/pull/4661) [`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b) Thanks [@marandaneto](https://github.com/marandaneto)! - Match local feature flag string operators, exact-value coercion, and JSON stringification with the flags service.
  (2026-09-01)
- Updated dependencies [[`444bf35`](https://github.com/PostHog/posthog-js/commit/444bf350ea2334d207f1b2a26ccaff2e04c4a03b), [`6ae173f`](https://github.com/PostHog/posthog-js/commit/6ae173fdae206b54614184e804c6cdf78c8fcdf3), [`6723395`](https://github.com/PostHog/posthog-js/commit/67233955a77840e35ce62067e4f5a4c5106a6e5a)]:
  - @posthog/core@1.50.0
  - posthog-node@5.51.5

## 2.1.3

### Patch Changes

- [#4651](https://github.com/PostHog/posthog-js/pull/4651) [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524) Thanks [@marandaneto](https://github.com/marandaneto)! - Treat omitted local evaluation properties as inconclusive for `is_not_set`.
  (2026-08-27)
- Updated dependencies [[`7902e44`](https://github.com/PostHog/posthog-js/commit/7902e445d0a66b93bd4c7febce04cdf8836ea86b), [`e899b1c`](https://github.com/PostHog/posthog-js/commit/e899b1cdc6fbe748b8adc59e3b6bebe24f3b0524)]:
  - @posthog/core@1.48.12
  - posthog-node@5.51.3

## 2.1.2

### Patch Changes

- [#4610](https://github.com/PostHog/posthog-js/pull/4610) [`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74) Thanks [@marandaneto](https://github.com/marandaneto)! - Share feature flag matching, hashing, variant, and payload evaluation helpers across the Node.js and Convex SDKs without changing their runtime-specific SemVer behavior.
  (2026-08-25)
- Updated dependencies [[`1faeb74`](https://github.com/PostHog/posthog-js/commit/1faeb749974a0c49ad86a6cb68ac4cd5f6414084), [`930de19`](https://github.com/PostHog/posthog-js/commit/930de1960872cb73d85bbeb71d8d5159d1740c74), [`d4eee8f`](https://github.com/PostHog/posthog-js/commit/d4eee8fe12de2caab4e91d6a0ada25ee6b822e12)]:
  - posthog-node@5.51.2
  - @posthog/core@1.48.11

## 2.1.1

### Patch Changes

- [#4578](https://github.com/PostHog/posthog-js/pull/4578) [`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916) Thanks [@marandaneto](https://github.com/marandaneto)! - Drop events when a before-send hook throws instead of sending the unmodified event.
  (2026-08-20)
- Updated dependencies [[`bae46bf`](https://github.com/PostHog/posthog-js/commit/bae46bfd11f73d3e62a6d0733144c180df354916), [`aef2f49`](https://github.com/PostHog/posthog-js/commit/aef2f493cc8d834780f6b670e15e909e6363c259)]:
  - @posthog/core@1.48.6
  - posthog-node@5.49.2

## 2.1.0

### Minor Changes

- [#4342](https://github.com/PostHog/posthog-js/pull/4342) [`fa3457f`](https://github.com/PostHog/posthog-js/commit/fa3457fcb21acf7bb1c9f217bd4b6445d763bb88) Thanks [@haacked](https://github.com/haacked)! - Support the `starts_with`, `not_starts_with`, `ends_with`, and `not_ends_with` property filter operators in feature flag local evaluation. Matching is case-insensitive and mirrors `icontains`, so flags using these operators no longer fall back to remote evaluation.
  (2026-08-05)

### Patch Changes

- Updated dependencies [[`fa3457f`](https://github.com/PostHog/posthog-js/commit/fa3457fcb21acf7bb1c9f217bd4b6445d763bb88)]:
  - posthog-node@5.48.0

## 2.0.33

### Patch Changes

- [#4247](https://github.com/PostHog/posthog-js/pull/4247) [`3b2e68d`](https://github.com/PostHog/posthog-js/commit/3b2e68dc17f13f1d6f0ef70c76b5e184d977b877) Thanks [@marandaneto](https://github.com/marandaneto)! - Flush feature flag access events before remote evaluation actions return.
  (2026-07-27)

## 2.0.32

### Patch Changes

- [#4061](https://github.com/PostHog/posthog-js/pull/4061) [`cc01eea`](https://github.com/PostHog/posthog-js/commit/cc01eea218219b1f36145143c62586c66c459e84) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Gate the feature-flag local-evaluation refresh loop so it no longer runs on installs that don't use it. The self-rescheduling loop and its 5-minute supervisor now no-op unless `POSTHOG_PERSONAL_API_KEY` is set — event-only and remote-flag projects no longer incur ~3k/day skipped scheduled executions or the log churn they produced. Adds `POSTHOG_DISABLE_LOCAL_EVALUATION` as an explicit off-switch for projects that set a key but don't want the background poll. Behavior is unchanged when a key is configured.
  (2026-07-03)

## 2.0.31

### Patch Changes

- [#4021](https://github.com/PostHog/posthog-js/pull/4021) [`89d486c`](https://github.com/PostHog/posthog-js/commit/89d486c753fdded6e25021a32ef6ced3f89cfb37) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Fix `POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` being ignored. The flag-refresh interval was read when the cron was registered, but Convex forwards component env vars only at runtime, so the value was always empty there and the cron was pinned to the 60s default. The refresh now runs as a self-rescheduling loop that reads the interval at runtime, with a supervisor cron that keeps the loop alive, so the configured interval is honoured.

  Fixes [#3957](https://github.com/PostHog/posthog-js/issues/3957). (2026-07-01)

## 2.0.30

### Patch Changes

- [#4006](https://github.com/PostHog/posthog-js/pull/4006) [`0063128`](https://github.com/PostHog/posthog-js/commit/0063128fc443158e44c9b6bab623420fc04d8c4c) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add `groupIdentifyImmediate()` to await the network request when identifying a group, mirroring `captureImmediate`/`identifyImmediate`/`aliasImmediate`. Useful in edge/serverless environments where the background queue may not flush. The Convex integration now uses it directly instead of routing `$groupidentify` through `captureImmediate`.
  (2026-06-30)
- Updated dependencies [[`0063128`](https://github.com/PostHog/posthog-js/commit/0063128fc443158e44c9b6bab623420fc04d8c4c)]:
  - @posthog/core@1.39.0
  - posthog-node@5.39.0

## 2.0.29

### Patch Changes

- [#3886](https://github.com/PostHog/posthog-js/pull/3886) [`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561) Thanks [@marandaneto](https://github.com/marandaneto)! - Stop sending deprecated no-op top-level `type`, `library`, and `library_version` fields in event batch payloads. Use `properties.$lib` and `properties.$lib_version` for SDK metadata; legacy queued `library` and `library_version` values are used as fallbacks when the official `$` properties are missing.
  (2026-06-18)
- Updated dependencies [[`e6d7fe2`](https://github.com/PostHog/posthog-js/commit/e6d7fe2a5f10d29b3df69392f584970e7a7a4561)]:
  - @posthog/core@1.35.2
  - posthog-node@5.38.1

## 2.0.28

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.3
  - posthog-node@5.36.17

## 2.0.27

### Patch Changes

- Updated dependencies [[`25822ac`](https://github.com/PostHog/posthog-js/commit/25822acc0d16f9f1d6fbbd65da57b3e060c6c558)]:
  - @posthog/core@1.32.2
  - posthog-node@5.36.16

## 2.0.26

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.32.1
  - posthog-node@5.36.15

## 2.0.25

### Patch Changes

- Updated dependencies [[`612f97a`](https://github.com/PostHog/posthog-js/commit/612f97adebd3d863602533180ac4bee3f3ed731d)]:
  - @posthog/core@1.32.0
  - posthog-node@5.36.14

## 2.0.24

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.4
  - posthog-node@5.36.13

## 2.0.23

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.3
  - posthog-node@5.36.12

## 2.0.22

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.2
  - posthog-node@5.36.11

## 2.0.21

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.31.1
  - posthog-node@5.36.10

## 2.0.20

### Patch Changes

- Updated dependencies [[`0c2acb9`](https://github.com/PostHog/posthog-js/commit/0c2acb9f30d545bb89d1f950ba8f840c76e47dc2)]:
  - @posthog/core@1.31.0
  - posthog-node@5.36.9

## 2.0.19

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.14
  - posthog-node@5.36.8

## 2.0.18

### Patch Changes

- [#3748](https://github.com/PostHog/posthog-js/pull/3748) [`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6) Thanks [@marandaneto](https://github.com/marandaneto)! - Reduce duplicate internal code found by dry4ts.
  (2026-06-09)
- Updated dependencies [[`7820929`](https://github.com/PostHog/posthog-js/commit/78209299874f932e55b0050d3b891f5c8dbd66a6)]:
  - posthog-node@5.36.7
  - @posthog/core@1.30.13

## 2.0.17

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.12
  - posthog-node@5.36.6

## 2.0.16

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.11
  - posthog-node@5.36.5

## 2.0.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.10
  - posthog-node@5.36.4

## 2.0.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.9
  - posthog-node@5.36.3

## 2.0.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.8
  - posthog-node@5.36.2

## 2.0.12

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.7
  - posthog-node@5.36.1

## 2.0.11

### Patch Changes

- Updated dependencies [[`9287c87`](https://github.com/PostHog/posthog-js/commit/9287c87b7d4cf00160269d0cc648074f27c0847a)]:
  - posthog-node@5.36.0

## 2.0.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.6
  - posthog-node@5.35.15

## 2.0.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.5
  - posthog-node@5.35.14

## 2.0.8

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.4
  - posthog-node@5.35.13

## 2.0.7

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.3
  - posthog-node@5.35.12

## 2.0.6

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.2
  - posthog-node@5.35.11

## 2.0.5

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.30.1
  - posthog-node@5.35.10

## 2.0.4

### Patch Changes

- Updated dependencies [[`f3cc6fa`](https://github.com/PostHog/posthog-js/commit/f3cc6fa8278547e8ea75c0b87d79cffa10158e45), [`3d4a76f`](https://github.com/PostHog/posthog-js/commit/3d4a76f323ac789df91448fdb05d356dc91bb87f)]:
  - posthog-node@5.35.9
  - @posthog/core@1.30.0

## 2.0.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.15
  - posthog-node@5.35.8

## 2.0.2

### Patch Changes

- Updated dependencies [[`d9ad199`](https://github.com/PostHog/posthog-js/commit/d9ad1993d320ffc899dd57ce2f1cf1787e9c6635)]:
  - @posthog/core@1.29.14
  - posthog-node@5.35.7

## 2.0.1

### Patch Changes

- [#3684](https://github.com/PostHog/posthog-js/pull/3684) [`714ffa5`](https://github.com/PostHog/posthog-js/commit/714ffa5874aa230ab49783d2415d54b23ffa54a1) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Fix the refresh cron not registering when `POSTHOG_PERSONAL_API_KEY` is forwarded from the installing app. Convex only forwards component env vars at runtime, so the previous load-time gate saw an empty value during deploy-time module analysis and silently dropped the cron. The cron now registers unconditionally and gates at runtime.

  Fixes [#3683](https://github.com/PostHog/posthog-js/issues/3683). (2026-05-28)

- Updated dependencies [[`7b84b75`](https://github.com/PostHog/posthog-js/commit/7b84b7599d076c9c3c86f923f7d56cf937ad9874)]:
  - @posthog/core@1.29.13
  - posthog-node@5.35.6

## 2.0.0

### Major Changes

- [#3662](https://github.com/PostHog/posthog-js/pull/3662) [`4285c40`](https://github.com/PostHog/posthog-js/commit/4285c406c5d68874a1da5aabfe52e3faa18903ae) Thanks [@richardsolomou](https://github.com/richardsolomou)! - v2 moves credentials onto the component via [Convex 1.39's typed env-var config](https://docs.convex.dev/components/authoring#environment-variables), bundles the flag-definitions refresh cron inside the component, and renames `POSTHOG_API_KEY` → `POSTHOG_PROJECT_TOKEN`.

  **Breaking changes:**
  - Requires Convex `^1.39.0` (peer dependency bumped).
  - `POSTHOG_API_KEY` env var renamed to `POSTHOG_PROJECT_TOKEN`, to clearly differentiate the project token (`phc_…`) from `POSTHOG_PERSONAL_API_KEY` (`phx_…` / `phs_…`). `POSTHOG_PROJECT_TOKEN` is now required at deploy time (Convex env validation enforces it); v1 silently no-op'd missing-token event sends at runtime.
  - `apiKey`, `host`, and `personalApiKey` no longer accepted on the `PostHog` client constructor — declare them as env vars on the component instead.
  - `apiKey` and `host` are no longer arguments to the component's actions (`capture`, `identify`, `evaluateFlag`, etc.). `refreshFlagDefinitions` no longer takes any arguments.
  - The refresh cron is now registered inside the component and only fires when `POSTHOG_PERSONAL_API_KEY` is set — delete any app-level `convex/crons.ts` that existed only to refresh PostHog flags.
  - `posthog.refreshFlagDefinitions(ctx)` renamed to `posthog.reloadFeatureFlags(ctx)` for parity with `posthog-node`.
  - Local-eval methods (`getFeatureFlag`, `isFeatureEnabled`, etc.) now **throw** when `POSTHOG_PERSONAL_API_KEY` isn't configured, pointing callers at the remote `evaluateFlag` methods. They still return `undefined` during the warm-up window when PAK is set but the cron hasn't fetched yet.
  - New optional `POSTHOG_FLAGS_POLLING_INTERVAL_SECONDS` env var lets you tune the cron cadence (default 60 seconds). Raise it on free-tier dev deployments to reduce function-call usage.

  See the migration guide in the README for the full diff. (2026-05-27)

## 1.0.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.12
  - posthog-node@5.35.5

## 1.0.9

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.11
  - posthog-node@5.35.4

## 1.0.8

### Patch Changes

- Updated dependencies [[`5568f12`](https://github.com/PostHog/posthog-js/commit/5568f12f46b4ebb7539f261edddda2f695ba03a2)]:
  - @posthog/core@1.29.10
  - posthog-node@5.35.3

## 1.0.7

### Patch Changes

- Updated dependencies [[`5d7a2d3`](https://github.com/PostHog/posthog-js/commit/5d7a2d336befb9c2b7be9ff1961d674623d33901)]:
  - posthog-node@5.35.2

## 1.0.6

### Patch Changes

- Updated dependencies [[`c806cca`](https://github.com/PostHog/posthog-js/commit/c806ccafdcc39b38e9554f8a17a8c2fbd3361dda)]:
  - @posthog/core@1.29.9
  - posthog-node@5.35.1

## 1.0.5

### Patch Changes

- Updated dependencies [[`18ea8b5`](https://github.com/PostHog/posthog-js/commit/18ea8b53f608607075c93bc18b29be8dfd41eb3f)]:
  - posthog-node@5.35.0
  - @posthog/core@1.29.8

## 1.0.4

### Patch Changes

- Updated dependencies [[`f42f371`](https://github.com/PostHog/posthog-js/commit/f42f3710f8e8788ecffce742face8ad34db3ef1c)]:
  - posthog-node@5.34.10

## 1.0.3

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.7
  - posthog-node@5.34.9

## 1.0.2

### Patch Changes

- Updated dependencies [[`12ef3f6`](https://github.com/PostHog/posthog-js/commit/12ef3f63d18831b8ceffe7e81cea07d0c8a392a7)]:
  - posthog-node@5.34.8

## 1.0.1

### Patch Changes

- Updated dependencies [[`a880dbc`](https://github.com/PostHog/posthog-js/commit/a880dbcbbfd01bbef939c627f3b541744e3c3587)]:
  - @posthog/core@1.29.6
  - posthog-node@5.34.7

## 1.0.0

### Major Changes

- [#3622](https://github.com/PostHog/posthog-js/pull/3622) [`a1a668e`](https://github.com/PostHog/posthog-js/commit/a1a668eab2f8b668f9e24fcfe039ea70237e56e8) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Feature flags are now evaluated **locally** in the Convex runtime instead of via a per-call action to PostHog. Your app schedules a cron that calls `posthog.refreshFlagDefinitions(ctx)` on whatever interval suits you; the component fetches `/flags/definitions`, caches the result in a Convex table, and feature flag methods read from that cache and evaluate flags in-process. Methods work in queries (not just actions) and benefit from Convex's reactivity — a query reading a flag re-runs automatically when definitions change.

  **Setup:** pass the keys through `new PostHog(components.posthog, { apiKey, personalApiKey, host })` in your `convex/posthog.ts`. Convex components run in an isolated env namespace, so the client captures the keys at construction time and forwards them to the component when `refreshFlagDefinitions(ctx)` is called. Add a `convex/crons.ts` that schedules `posthog.refreshFlagDefinitions(ctx)` — see the README for the exact shape.

  Two evaluation paths in this release. Pick the one that fits the flag:
  - **Local** (`getFeatureFlag`, `isFeatureEnabled`, `getFeatureFlagPayload`, `getFeatureFlagResult`, `getAllFlags`, `getAllFlagsAndPayloads`) — query/mutation/action context, no per-call round trip, reactive. Requires `personalApiKey`. Returns `null`/`undefined` when local eval can't reach a verdict (experience continuity, static cohorts, the `is_not_set` operator, or properties you don't pass in).
  - **Remote** (`evaluateFlag`, `evaluateFlagPayload`, `evaluateAllFlags`) — action context only. Hits PostHog's `/flags` endpoint directly via `posthog-node`'s `evaluateFlags`. No `personalApiKey` needed. Handles every flag.

  **Breaking changes** in this major release:
  - Feature flag methods (`getFeatureFlag`, `isFeatureEnabled`, `getFeatureFlagPayload`, `getFeatureFlagResult`, `getAllFlags`, `getAllFlagsAndPayloads`) now accept any context with `runQuery` (queries, mutations, or actions) instead of requiring an action context.
  - Methods return `undefined` (or empty objects for the all-flags methods) when local evaluation can't reach a verdict. They no longer fall back to a server `/flags` request.
  - The `sendFeatureFlagEvents` option has been removed; with local evaluation there is no server-side `/flags` call to emit those events.
  - The component now declares a `flagDefinitions` table — re-deploy the component to apply the schema change.
  - The component no longer ships its own cron. Consumers schedule the refresh themselves via `convex/crons.ts`, which makes the polling interval explicit and gives the parent app's env vars a way to reach the action. (2026-05-19)

### Patch Changes

- Updated dependencies [[`e119eec`](https://github.com/PostHog/posthog-js/commit/e119eec0e4eaa3d6501d87cb745f25bbf247dcf7)]:
  - posthog-node@5.34.6

## 0.2.33

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.5
  - posthog-node@5.34.5

## 0.2.32

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.4
  - posthog-node@5.34.4

## 0.2.31

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.3
  - posthog-node@5.34.3

## 0.2.30

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.29.2
  - posthog-node@5.34.2

## 0.2.29

### Patch Changes

- Updated dependencies [[`4b895bf`](https://github.com/PostHog/posthog-js/commit/4b895bf0151f24c0b72e8ce4cae47906795b29b8)]:
  - @posthog/core@1.29.1
  - posthog-node@5.34.1

## 0.2.28

### Patch Changes

- Updated dependencies [[`ad60818`](https://github.com/PostHog/posthog-js/commit/ad60818222252f1b65bb8778b12862c287168422)]:
  - @posthog/core@1.29.0
  - posthog-node@5.34.0

## 0.2.27

### Patch Changes

- Updated dependencies [[`223d925`](https://github.com/PostHog/posthog-js/commit/223d9255e3dfb02af099b7529292cb56854daa77)]:
  - @posthog/core@1.28.7
  - posthog-node@5.33.7

## 0.2.26

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.6
  - posthog-node@5.33.6

## 0.2.25

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.5
  - posthog-node@5.33.5

## 0.2.24

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.4
  - posthog-node@5.33.4

## 0.2.23

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.28.3
  - posthog-node@5.33.3

## 0.2.22

### Patch Changes

- Updated dependencies [[`220cd61`](https://github.com/PostHog/posthog-js/commit/220cd61e332ca4982c7bc3b6f740d797ef9e4e7f), [`255b273`](https://github.com/PostHog/posthog-js/commit/255b27380658b450d1427d4a478e4d7a4bf773f1)]:
  - @posthog/core@1.28.2
  - posthog-node@5.33.2

## 0.2.21

### Patch Changes

- Updated dependencies [[`8aee3d5`](https://github.com/PostHog/posthog-js/commit/8aee3d55f8e2bf7a14a534c940327d8e08ba64f6)]:
  - @posthog/core@1.28.1
  - posthog-node@5.33.1

## 0.2.20

### Patch Changes

- Updated dependencies [[`f8bc02f`](https://github.com/PostHog/posthog-js/commit/f8bc02f946b51f27f55f97351ca8d81a1fa54e9d)]:
  - posthog-node@5.33.0

## 0.2.19

### Patch Changes

- Updated dependencies [[`cf56753`](https://github.com/PostHog/posthog-js/commit/cf56753d775225df2751dee2de7987d4a47fef8c), [`04db756`](https://github.com/PostHog/posthog-js/commit/04db75663208251d1b09c80b09e5d00188e897fd)]:
  - @posthog/core@1.28.0
  - posthog-node@5.32.1

## 0.2.18

### Patch Changes

- Updated dependencies [[`70ba8f8`](https://github.com/PostHog/posthog-js/commit/70ba8f84649680a8c5e85b0deae00741075dc21b)]:
  - posthog-node@5.32.0

## 0.2.17

### Patch Changes

- Updated dependencies [[`974e4b2`](https://github.com/PostHog/posthog-js/commit/974e4b273d36399e9491c88eb0a95aa23bca69b3)]:
  - posthog-node@5.31.0

## 0.2.16

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.9
  - posthog-node@5.30.8

## 0.2.15

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.8
  - posthog-node@5.30.7

## 0.2.14

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.7
  - posthog-node@5.30.6

## 0.2.13

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.6
  - posthog-node@5.30.5

## 0.2.12

### Patch Changes

- Updated dependencies [[`70508df`](https://github.com/PostHog/posthog-js/commit/70508dfd7dd1201dd9c61c126a3c27ad39311c6a)]:
  - @posthog/core@1.27.5
  - posthog-node@5.30.4

## 0.2.11

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.4
  - posthog-node@5.30.3

## 0.2.10

### Patch Changes

- Updated dependencies []:
  - @posthog/core@1.27.3
  - posthog-node@5.30.2

## 0.2.9

### Patch Changes

- Updated dependencies [[`daf028d`](https://github.com/PostHog/posthog-js/commit/daf028d553f756b9f58c01b848ad2d431239458b)]:
  - @posthog/core@1.27.2
  - posthog-node@5.30.1

## 0.2.8

### Patch Changes

- Updated dependencies [[`eadbcd7`](https://github.com/PostHog/posthog-js/commit/eadbcd7b15e48e6d04f7cac487df25db2f73e9a7)]:
  - posthog-node@5.30.0

## 0.2.7

### Patch Changes

- Updated dependencies [[`96f19b7`](https://github.com/PostHog/posthog-js/commit/96f19b79d563937ed8f98e12796eee541a2dae7f)]:
  - @posthog/core@1.27.1
  - posthog-node@5.29.7

## 0.2.6

### Patch Changes

- Updated dependencies [[`1a8b727`](https://github.com/PostHog/posthog-js/commit/1a8b7277c50a42bbb3f736afd530ff1c3389a7de)]:
  - @posthog/core@1.27.0
  - posthog-node@5.29.6

## 0.2.5

### Patch Changes

- Updated dependencies [[`922a1c1`](https://github.com/PostHog/posthog-js/commit/922a1c1838a5ed2ad37f59dade5fc3cc81bb4246)]:
  - @posthog/core@1.26.0
  - posthog-node@5.29.5

## 0.2.4

### Patch Changes

- Updated dependencies [[`b26c57c`](https://github.com/PostHog/posthog-js/commit/b26c57c31574c6e2fddcf6a98551421fe90b559d)]:
  - posthog-node@5.29.4

## 0.2.3

### Patch Changes

- [#3426](https://github.com/PostHog/posthog-js/pull/3426) [`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65) Thanks [@marandaneto](https://github.com/marandaneto)! - Trim surrounding whitespace from user-provided API keys, personal API keys, and host config values before using them.
  (2026-04-21)
- Updated dependencies [[`1a0b58d`](https://github.com/PostHog/posthog-js/commit/1a0b58d1d07c61662169d3bc56eed8cfd8855d65)]:
  - @posthog/core@1.25.3
  - posthog-node@5.29.3

## 0.2.2

### Patch Changes

- Updated dependencies [[`c735b08`](https://github.com/PostHog/posthog-js/commit/c735b08577f8fa85935dcec5bc5814870ac4ed56)]:
  - @posthog/core@1.25.2
  - posthog-node@5.29.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`57ee5b2`](https://github.com/PostHog/posthog-js/commit/57ee5b25fd2c97f334f52b4eba28ea925033d6ed)]:
  - @posthog/core@1.25.1
  - posthog-node@5.29.1

## 0.2.0

### Minor Changes

- [#3302](https://github.com/PostHog/posthog-js/pull/3302) [`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11) Thanks [@dmarticus](https://github.com/dmarticus)! - preserve $set_once semantics in local flag evaluation cache
  (2026-04-07)

### Patch Changes

- Updated dependencies [[`fc5589f`](https://github.com/PostHog/posthog-js/commit/fc5589fcc51bd53ba818822831867d3c00d83a11)]:
  - @posthog/core@1.25.0
  - posthog-node@5.29.0

## 0.1.19

### Patch Changes

- Updated dependencies [[`a01a3d5`](https://github.com/PostHog/posthog-js/commit/a01a3d55dc134b1b269be58c7922ce3780c57fc5)]:
  - @posthog/core@1.24.6
  - posthog-node@5.28.11

## 0.1.18

### Patch Changes

- [#3309](https://github.com/PostHog/posthog-js/pull/3309) [`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371) Thanks [@marandaneto](https://github.com/marandaneto)! - Extract CLI and sourcemap utilities from @posthog/core into @posthog/plugin-utils to remove cross-spawn from React Native dependencies
  (2026-04-01)
- Updated dependencies [[`197eeda`](https://github.com/PostHog/posthog-js/commit/197eeda0b09fd2671a8a40f1bfd48a7b940f7371)]:
  - @posthog/core@1.24.5
  - posthog-node@5.28.10

## 0.1.17

### Patch Changes

- Updated dependencies [[`a863914`](https://github.com/PostHog/posthog-js/commit/a863914bca09643f2aef7ca029b96de9cbfbc24c)]:
  - @posthog/core@1.24.4
  - posthog-node@5.28.9

## 0.1.16

### Patch Changes

- Updated dependencies [[`4bdfdbc`](https://github.com/PostHog/posthog-js/commit/4bdfdbcfe6a5600664a609a6b17c7d7cb72cd20f)]:
  - @posthog/core@1.24.3
  - posthog-node@5.28.8

## 0.1.15

### Patch Changes

- Updated dependencies [[`8d34289`](https://github.com/PostHog/posthog-js/commit/8d34289f7cf91945223eed4366b11fb187a63a40)]:
  - @posthog/core@1.24.2
  - posthog-node@5.28.7

## 0.1.14

### Patch Changes

- Updated dependencies [[`5784dca`](https://github.com/PostHog/posthog-js/commit/5784dcaeb71f7e67d9c9df28f116886a573d19df)]:
  - posthog-node@5.28.6

## 0.1.13

### Patch Changes

- Updated dependencies [[`314120a`](https://github.com/PostHog/posthog-js/commit/314120aa2377b3c8031dd774833fe9082ecdbd39)]:
  - @posthog/core@1.24.1
  - posthog-node@5.28.5

## 0.1.12

### Patch Changes

- Updated dependencies [[`9cd2313`](https://github.com/PostHog/posthog-js/commit/9cd23138343e1020811f85853d6016cc985bb24f)]:
  - @posthog/core@1.24.0
  - posthog-node@5.28.4

## 0.1.11

### Patch Changes

- Updated dependencies [[`697e423`](https://github.com/PostHog/posthog-js/commit/697e4237ca945caa33b26f35872951ad0e7530d4)]:
  - posthog-node@5.28.3

## 0.1.10

### Patch Changes

- Updated dependencies [[`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a), [`bc30c2d`](https://github.com/PostHog/posthog-js/commit/bc30c2d988bb307e811d97711f208c125eefba3a)]:
  - @posthog/core@1.23.4
  - posthog-node@5.28.2

## 0.1.9

### Patch Changes

- [#3226](https://github.com/PostHog/posthog-js/pull/3226) [`a8ca323`](https://github.com/PostHog/posthog-js/commit/a8ca32334ce51fd3162609439a290b6458929b42) Thanks [@richardsolomou](https://github.com/richardsolomou)! - fix: support $-prefixed property keys (e.g. $ai_model, $set) by JSON-serializing properties before passing through Convex's value system
  (2026-03-11)
- Updated dependencies [[`4009c15`](https://github.com/PostHog/posthog-js/commit/4009c15c85c96b5cf99fdbcda448b9893c95541e)]:
  - @posthog/core@1.23.3
  - posthog-node@5.28.1

## 0.1.8

### Patch Changes

- Updated dependencies [[`33e9fb4`](https://github.com/PostHog/posthog-js/commit/33e9fb4b3fae3676e10bdc2b0990e8ec229dd5be)]:
  - posthog-node@5.28.0

## 0.1.7

### Patch Changes

- Updated dependencies [[`4601bbc`](https://github.com/PostHog/posthog-js/commit/4601bbc3d8456ce36ea1065a44101415501d4729)]:
  - posthog-node@5.27.1

## 0.1.6

### Patch Changes

- Updated dependencies [[`2eff595`](https://github.com/PostHog/posthog-js/commit/2eff595e137f2b430092ec4330a42261fb470764)]:
  - posthog-node@5.27.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`5e8d5fc`](https://github.com/PostHog/posthog-js/commit/5e8d5fc9c12e5545e015c9c5556167b9fb279347)]:
  - @posthog/core@1.23.2
  - posthog-node@5.26.2

## 0.1.4

### Patch Changes

- Updated dependencies [[`0dc03b0`](https://github.com/PostHog/posthog-js/commit/0dc03b02c6dc69dab3038efa2d2a56785e2fa276)]:
  - posthog-node@5.26.1

## 0.1.3

### Patch Changes

- Updated dependencies [[`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd), [`d43e90d`](https://github.com/PostHog/posthog-js/commit/d43e90df464b697a3aa0b46084d97a773a699abd)]:
  - posthog-node@5.26.0

## 0.1.2

### Patch Changes

- Updated dependencies [[`301e75a`](https://github.com/PostHog/posthog-js/commit/301e75a8ecd7a983fc634d9ad9b521c8007a51d1)]:
  - posthog-node@5.25.0

## 0.1.1

### Patch Changes

- [#3111](https://github.com/PostHog/posthog-js/pull/3111) [`cb4351a`](https://github.com/PostHog/posthog-js/commit/cb4351aa0764c70721246983cd7bd4246d4b958b) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Initial release of @posthog/convex - PostHog analytics integration for Convex
  (2026-02-18)
- Updated dependencies [[`9dbc05e`](https://github.com/PostHog/posthog-js/commit/9dbc05ed65ddc8c37c9262b9aebfc51d0c748971)]:
  - @posthog/core@1.23.1
  - posthog-node@5.24.17

## 0.1.0

### Minor Changes

- [#3110](https://github.com/PostHog/posthog-js/pull/3110) [`7a858f7`](https://github.com/PostHog/posthog-js/commit/7a858f7bdaf904dd4bfe578a4d844bf9edcf84c6) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Initial release of @posthog/convex - PostHog analytics integration for Convex
  (2026-02-17)

## 0.1.0

### Minor Changes

- [#3077](https://github.com/PostHog/posthog-js/pull/3077) [`25ea963`](https://github.com/PostHog/posthog-js/commit/25ea963fbba0366cfd9520587c956282aca2f801) Thanks [@richardsolomou](https://github.com/richardsolomou)! - Initial release of @posthog/convex - PostHog analytics integration for Convex
  (2026-02-17)

### Patch Changes

- Updated dependencies [[`e962f01`](https://github.com/PostHog/posthog-js/commit/e962f01c80476b9325f0bbb4ca591820cfb9f338)]:
  - @posthog/core@1.23.0
  - posthog-node@5.24.16
