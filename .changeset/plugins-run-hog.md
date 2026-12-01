---
'@posthog/plugin-utils': minor
'@posthog/webpack-plugin': minor
'@posthog/rollup-plugin': minor
'@posthog/nextjs-config': minor
'@posthog/nuxt': minor
---

The sourcemap plugins now run hog, PostHog's new CLI, instead of posthog-cli.

In GitHub Actions, GitLab.com and Depot CI you no longer need a personal API key: run `hog ci setup` once in your repository, remove `personalApiKey`, and uploads use the job's OIDC token.

If you set posthog-cli environment variables, rename them to their `HOG_` names. The old names still work for now, with a warning. A `cliBinaryPath` that points at posthog-cli is ignored, also with a warning, and hog runs instead. hog comes from an optional dependency, so don't install with `--omit=optional`. The [migration guide](https://posthog.com/docs/cli/migrating) has the details.
