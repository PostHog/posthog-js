## Releases

Releases are managed with [Changesets](https://github.com/changesets/changesets).

### Creating a changeset

Never add changesets for modules under `packages/rrweb/`; they are built with `posthog-js`. For rrweb changes that require a release, add only a `posthog-js` changeset.

Before submitting a PR with a publishable change, create a changeset by running:

```bash
pnpm changeset
```

The CLI will ask which packages changed, what version bump they need (major/minor/patch), and how the change should appear in the changelog. It creates a Markdown file in `.changeset/`.

Keep each changeset description to one short, user-facing line, similar to a PR title. State the fix or feature, not implementation details, test results, or the investigation history. Put longer explanations in the PR description or documentation.

### Publishing

Changes to `.changeset/` on `main` trigger the [`Release` workflow](https://github.com/PostHog/posthog-js/actions/workflows/release.yml). It can also be started through workflow dispatch. The workflow:

1. Stops if a package version on `main` was never released (see [Unfinished releases](#unfinished-releases)).
2. Applies the pending version bump in a separate checkout, without release credentials, and builds and packs the packages it would publish. A failure here stops the release before approval and before anything reaches `main`.
3. Waits for approval and creates the version-bump commit on `main`.
4. If the version of the `posthog-js` browser package changed, builds and uploads its immutable browser and toolbar assets to the US and EU S3 buckets. Only after both regions verify successfully does a second phase promote the major-version and compatibility aliases, using the same build artifacts.
5. Publishes the changed packages to npm.
6. Creates package tags and GitHub releases. The release notes include the changelog sections of skipped versions, back to the last tag.
7. Dispatches downstream dependency upgrades and reports the result in Slack.

### Electron releases

`@posthog/electron` uses the shared [Release workflow](.github/workflows/release.yml) and its normal npm `latest` tag. The initial version is `0.1.0`. The manifest and changelog already contain this version; do not add an Electron bump to initiate the first publication. Use Changesets normally for subsequent changes. Electron does not publish CDN assets.

- **First publication:** Confirm npm scope rights and trusted publishing with the npm package owner. Configure the trusted publisher for `PostHog/posthog-js`, workflow `release.yml`, like the other SDKs. The `NPM Release` environment gates the version-bump job; the shared publish job uses OIDC. If npm requires an initial bootstrap before it permits trusted publishing, an npm scope maintainer must approve the immutable source, tarball digest, and any provenance exception before publishing that artifact. Do not add a token fallback to CI.
- **Runtime readiness:** Record native runtime and published SDK harness results for the release candidate. [Platform CI](https://github.com/PostHog/posthog-js/actions/runs/44535279519) passed nine local-tarball combinations across macOS, Windows, and Linux on Electron 41.0.2, 42.4.0, and 43.0.0. The [optional-feature lane](https://github.com/PostHog/posthog-js/actions/runs/44535279528) covered macOS/Electron 42.4.0 only. This is not evidence of signed installers, runtime behavior with registry-resolved dependencies, or published harness acceptance.

Before approval, record the reviewed source, version and validation results. After publication, query npm for the exact version, integrity, and provenance; verify that the `latest` tag points to that version. If npm succeeds but a later step fails, verify the existing version rather than attempting to republish it.

### `posthog-js` S3/CDN gate

The `posthog-js` S3 release happens before npm publishing. When `posthog-js` changes, every npm publish job is gated on:

- successfully identifying the new browser version;
- building the browser distribution;
- building the toolbar for both regional asset hosts; and
- successfully uploading and verifying immutable assets in both the US and EU S3 buckets; and
- successfully promoting and verifying aliases in both regions (prereleases verify immutable assets but do not write aliases).

If any of that work fails, no package from the coordinated npm release is published. If `posthog-js` did not change, its S3 jobs are skipped and npm publishing proceeds normally.

A stable `posthog-js` release uploads:

- immutable versioned assets under `/static/<version>/`;
- mutable major-version aliases under `/static/<major>/`; and
- top-level compatibility aliases under `/static/`.

The integrity manifest is published only under `/static/<version>/integrity.json`, never at the mutable aliases.

Prerelease versions receive only immutable versioned assets. The workflow does not purge CDN caches. Mutable aliases use `Cache-Control: public, max-age=300`, so they can continue serving cached bytes for up to five minutes. Versioned assets use `Cache-Control: public, max-age=31536000, immutable`.

### `@posthog/browser` S3 publication

S3 publication runs independently of npm publication. The workflow compares `packages/browser-next/package.json` at the pinned Changesets version-bump commit with its parent and publishes S3 assets when its version changed. This decision remains the same on retries, regardless of npm publication status.

The workflow builds `pnpm --filter @posthog/browser build:cdn` once from the pinned Changesets version-bump commit, after building workspace dependencies. Both regions and phases consume the same `posthog-browser-dist` artifact, containing `script.js`, deferred chunks, and source maps.

Stable releases publish byte-identical trees at:

- `/static/browser/<exact-package-version>/` with `Cache-Control: public, max-age=31536000, immutable`;
- `/static/browser/<major>/` with `Cache-Control: public, max-age=300`.

Prereleases publish only the exact-version tree. Dependencies are uploaded and verified before `script.js` in both phases. Historical hashed chunks are retained for cached entries. Alias promotion is not atomic across objects or regions and does not purge CDN caches.

Before stable alias promotion, the workflow requires the release version to match the current package version on `main`. Superseded retries can repair immutable URLs but cannot promote aliases, even if the newer version's S3 publication failed; retry the latest release instead. When running the phases manually, confirm the target version matches `main` before promoting aliases.

```sh
node tooling/release/src/cli.ts upload-browser-s3 "$BUCKET" "$VERSION" --immutable-only
# After immutable uploads succeed in both US and EU:
node tooling/release/src/cli.ts upload-browser-s3 "$BUCKET" "$VERSION" --aliases-only
```

Both phases use the shared checksum, metadata, conditional-write, concurrency, and retry helpers below. Alias promotion re-verifies immutable assets. Keep the original artifact for retries; it is retained for 30 days. If it is unavailable, publish a new version rather than rebuilding into an immutable path. The manual recovery workflow below applies to `posthog-js`.

**Deployment prerequisite:** confirm both asset-bucket OIDC roles can HEAD/GET and conditionally PUT the `static/browser/` prefix, and both asset CDNs serve it with the uploaded MIME/cache metadata. Local tests do not establish IAM authorization or public availability.

### Retry and resume behavior

S3 operations run with at most eight assets in flight per job. Each PUT uses a replayable buffer and the AWS SDK's standard retry strategy (exponential backoff with jitter, at most four attempts). Started operations drain before a failed phase exits; subsequent phases do not start on failure.

A retry checks existing immutable objects against the local artifact's SHA-256, length, content type, cache control, and absence of content encoding. Identical objects are skipped, missing objects are uploaded with `If-None-Match: *`, and conflicting objects fail without overwriting. Older objects without a full-object SHA-256 are downloaded and hashed; ETag is not treated as a content checksum. Permission and lookup failures are not treated as missing objects. A conditional-write conflict after a lost acknowledgement is accepted only after verifying the existing object matches.

For `posthog-js`, keep the original SDK and regional toolbar artifacts when retrying. A rebuild from the same commit is not necessarily byte-identical, and a different toolbar revision must not silently replace immutable assets. Only explicitly approved recovery may force replacement of conflicting objects.

The `posthog-js` CLI retains its combined upload mode for compatibility. Workflows use `upload-s3 <bucket> <version> --immutable-only`, followed by `--aliases-only` behind a cross-region barrier. Alias-only mode re-verifies the complete immutable set before writing aliases and cannot be combined with `--force-overwrite` or `--immutable-only`. No compressed asset format, public path, or cache lifetime changes are introduced.

PostHoggers can join [`#alerts-posthog-js`](https://posthog.slack.com/archives/C07HTMN9X47) for release workflow failure notifications.

### Failed or cancelled release

The independent [release failure notification workflow](.github/workflows/release-failure-notification.yml) checks every completed release attempt on `main` and on the `posthog-node-5` maintenance branch, and alerts if a job failed, timed out, or was cancelled. This includes runner startup failures and cancellations with job records. It also alerts when the run did not succeed, no job failed, and an npm publish job (`Publish packages` or `Publish posthog-js`) was never created, for example when GitHub Actions stops a run before the publish jobs start. Maintenance runs skip `Publish posthog-js`, so only `Publish packages` counts there. Once every npm publish job succeeds, alerts describe follow-up problems rather than claiming the release failed, and the workflow alerts if the released Slack notification was skipped. It only acts on runs that a push or a manual dispatch started in this repository.

Cancelled runs with no jobs are ignored, including superseded queued runs and manual cancellations before any job is created. A version-bump failure before any steps ran is also ignored when the rejection-reply step confirms an explicit rejection in the same attempt and no other job failed.

Job inspection retries transient GitHub API failures up to three times. If inspection still fails, it logs the HTTP status or error type and message, then posts a fallback alert with the overall run status and logs link so the release can be checked manually. Error diagnostics stay in the run log, not in the Slack message.

Alerts reply to the approval thread in the release approvals Slack channel. The release workflow preserves the thread timestamp in a run artifact for 30 days, independently of release approval. Failed-job reruns reuse the latest available thread from the same or an earlier attempt. If the timestamp is missing, invalid, or unavailable, the alert falls back to a new channel message, so it does not depend on the approval notification succeeding. The failure message surfaces Slack API errors rather than silently ignoring them. The notification workflow must be present on the default branch to run.

### Unfinished releases

The version-bump commit reaches `main` before npm publishing. If publishing then fails, `main` holds versions that npm doesn't have. Until those versions have tags, every new `Release` run fails in **Check for changesets** and names them. This includes the run that the version-bump commit itself starts. A maintenance branch only checks its own package.

To finish the release:

1. Open the `Release` run that created the version-bump commit and select **Re-run failed jobs**. It keeps the commit, publishes only what npm doesn't have, and creates missing tags and GitHub releases. Don't use **Re-run all jobs**: it starts again from the current `main`, so it stops at the same check.
2. Re-run the failed jobs of the blocked run, if it had changesets to release.

If re-running the failed jobs isn't possible:

- **The `posthog-js` S3 upload can't be resumed**, for example because the toolbar artifacts expired after one day. Use [Manual S3 recovery](#manual-s3-recovery) with `publish_to_npm=true`. The other packages of that release are still unpublished. To publish them, open the original run and re-run only the **Check posthog-js version for S3** job. It now finds `posthog-js` on npm, and the publish jobs that depend on it run again.
- **The version is on npm, but the tag is missing.** Create the `<package>@<version>` tag on the version-bump commit, and its GitHub release, by hand. Never abandon a version that is on npm.

As a last resort, abandon the version. Merge a changeset for every package that the check names, then run the `Release` workflow manually from the same branch with `allow_untagged=true`. The run fails before it commits if a named package isn't bumped. The next GitHub release includes the notes of the abandoned version.

## Manual S3 recovery

S3 recovery is an exceptional path for repairing a failed or incomplete browser release. If the failure was transient and the original run is still safe to resume, first retry its failed jobs. Use recovery when the original run cannot be completed safely, for example when one regional upload succeeded before the other failed or an existing release is missing immutable assets.

Recovery always rebuilds the browser SDK and toolbar, then uploads missing assets or verifies matching ones. It is not an npm-only, alias-only, artifact-promotion, rollback, or S3 deletion mechanism. If a bad version is already live, ship a corrected patch and deprecate the bad npm version if needed. Do not use recovery to point mutable aliases at an earlier release.

### Starting recovery

1. Open the [`Release` workflow](https://github.com/PostHog/posthog-js/actions/workflows/release.yml).
2. Select **Run workflow** and run it from `main`.
3. Set `target_version` and review the recovery inputs below.
4. Confirm that **Validate recovery inputs** resolved the intended SDK version, SDK commit, and toolbar commit.
5. Have an eligible reviewer approve the protected `S3 Recovery` environment.
6. Monitor every requested regional build and upload, then verify the resulting assets.

After validation, the workflow notifies `#approvals-client-libraries` with the target, validated source commits, regions, and selected recovery options. Slack delivery is best-effort and does not bypass the protected approval.

### Recovery inputs

| Input                   | Default | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `target_version`        | empty   | Required S3 destination version, for example `1.418.2`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `source_sha`            | empty   | Full `PostHog/posthog-js` commit to build. When empty, resolves the `posthog-js@<target_version>` tag. A version that never received a tag requires its full version-bump commit SHA. The commit must be current `main` or an ancestor.                                                                                                                                                                                                                                                                                               |
| `toolbar_sha`           | empty   | Full `PostHog/posthog` commit used to build the toolbar. When empty, uses current `master`. The commit must be current `master` or an ancestor. Normal releases resolve `PostHog/posthog@master` at release time rather than pinning it to the SDK version. The `DEV_REPO` Actions variable overrides the source repository. It must name a `PostHog/<repo>` repository that the upgrader GitHub App is installed on. To reproduce a release, copy the toolbar commit from the original run's **Resolve toolbar source** job summary. |
| `region`                | `all`   | `all`, `us`, or `eu`. Updating latest aliases or publishing to npm requires `all`.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `update_latest_aliases` | `false` | Also updates `/static/` and `/static/<major>/`. Leave disabled for an older release or immutable-only repair.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `publish_to_npm`        | `false` | After both S3 regions succeed, publish and finalize an unpublished current `posthog-js` version. This requires latest aliases, both regions, `NPM Release` approval, and OIDC.                                                                                                                                                                                                                                                                                                                                                        |
| `force_overwrite`       | `false` | Allows existing immutable `/static/<version>/` objects to be replaced. By default identical immutable assets are verified and skipped; conflicting assets are refused, and conditional writes protect against races. Overwriting does not purge CDN caches.                                                                                                                                                                                                                                                                           |

S3-only recovery permits the selected SDK package version to differ from `target_version` so an explicitly reviewed source can repair a destination path. The resolved source version appears in the approval summary and Slack message. Approve a mismatch only when it is intentional; otherwise the destination path would identify bytes from a different package version.

Use `force_overwrite` only after checking which objects the earlier attempt created and confirming the selected SDK and toolbar commits. Matching immutable assets no longer require overwrite permission; different bytes or HTTP metadata still require an explicitly reviewed `force_overwrite=true` repair. Recovery rebuilds artifacts and uploads or verifies the immutable assets before alias promotion. Force applies only to the immutable phase; alias promotion always verifies the rebuilt artifacts match the stored immutable objects.

### Approval and publication safeguards

Before selected source code is built, recovery validates that:

- the recovery workflow is running from `posthog-js@main`;
- the SDK source is current `PostHog/posthog-js@main` or an ancestor;
- that SDK revision pins a stable pnpm version of at least `10.34.5` on 10.x or `11.11.0` on later versions (recovery will not substitute a different toolchain); and
- the toolbar source is current `PostHog/posthog@master` or an ancestor.

An independent `S3 Recovery` approval is then required before checking out and executing the selected sources. Actual bucket access uses AWS OIDC under `S3 Upload`.

Optional npm finalization is allowed only when the source and target versions match, the source is the current version-bump commit on `main`, and neither the npm version nor release tag already exists. It requires both regions and latest aliases, waits for S3 success, and runs under the protected `NPM Release` environment with npm OIDC.

### Regional failures

US and EU immutable uploads run independently. Neither region starts alias promotion until every requested region's immutable upload and verification succeeds. Recovery uses the same barrier; alias updates still require `region=all`. This prevents an immutable-upload failure from exposing new aliases in just one region, but alias promotion itself remains non-atomic across objects and regions. If an alias phase fails, some aliases may already be updated; npm remains blocked until both regions succeed.

For an immutable-only retry, select only the failed region and leave latest aliases disabled. If a stable-alias update partially succeeds, inspect both regions and ask `#team-client-libraries` before retrying; alias updates require `region=all`.

### Verifying recovery

Verify representative immutable assets from both direct asset hosts:

```bash
set -euo pipefail
VERSION=1.418.2

for host in us-assets.i.posthog.com eu-assets.i.posthog.com; do
    for file in array.js recorder.js toolbar.js; do
        curl --fail --silent --show-error --output /dev/null \
            "https://${host}/static/${VERSION}/${file}"
    done
done
```

These requests verify availability, not the bytes held by every cache. After `force_overwrite`, inspect the upload jobs and compare a cache-busted response with the workflow's `s3-recovery-posthog-js-dist` artifact:

```bash
set -euo pipefail
RUN_ID=123456789
artifact_dir=$(mktemp -d)

gh run download "$RUN_ID" \
    --repo PostHog/posthog-js \
    --name s3-recovery-posthog-js-dist \
    --dir "$artifact_dir"

for host in us-assets.i.posthog.com eu-assets.i.posthog.com; do
    downloaded_file="$artifact_dir/${host}-array.js"
    curl --fail --silent --show-error \
        "https://${host}/static/${VERSION}/array.js?recovery-check=$(date +%s)" \
        --output "$downloaded_file"
    cmp "$artifact_dir/array.js" "$downloaded_file"
done
```

Immutable responses have long-lived cache headers, and recovery does not purge copies already held by browsers or CDN edges. A successful cache-busted comparison does not invalidate those older cached responses.

If latest aliases were updated, also verify `/static/array.js` and `/static/<major>/array.js` in both regions after allowing up to five minutes for their `max-age=300` cache lifetime.

If npm finalization was requested, verify npm, the tag, and the GitHub release:

```bash
set -euo pipefail

test "$(npm view "posthog-js@${VERSION}" version)" = "$VERSION"
test -n "$(git ls-remote --tags https://github.com/PostHog/posthog-js.git \
    "refs/tags/posthog-js@${VERSION}")"
gh release view "posthog-js@${VERSION}" \
    --repo PostHog/posthog-js \
    --json tagName,url
```
