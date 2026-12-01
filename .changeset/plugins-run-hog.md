---
'@posthog/plugin-utils': minor
'@posthog/webpack-plugin': minor
'@posthog/rollup-plugin': minor
'@posthog/nextjs-config': minor
'@posthog/nuxt': minor
---

No API key needed in CI with OIDC: the sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli, so `personalApiKey` is optional after `hog ci setup`

If your build sets posthog-cli environment variables, rename them to the hog ones. The plugins still read the old names for now, and print a warning for each:

| posthog-cli                                | hog                      |
| ------------------------------------------ | ------------------------ |
| `POSTHOG_CLI_DRY_RUN`                      | `HOG_DRY_RUN`            |
| `POSTHOG_CLIENT_RATE_LIMIT`                | `HOG_RATE_LIMIT`         |
| `POSTHOG_CLI_SOURCEMAP_UPLOAD_CONCURRENCY` | `HOG_UPLOAD_CONCURRENCY` |
| `POSTHOG_RELEASE_MODE`                     | `HOG_RELEASE_MODE`       |
| `POSTHOG_HOME`                             | `HOG_HOME`               |

A `cliBinaryPath` that points at posthog-cli also needs to point at hog 1.0.0 or later. See https://posthog.com/docs/cli/migrating.
