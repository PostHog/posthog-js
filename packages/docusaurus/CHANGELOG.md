# posthog-docusaurus

## 2.1.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

## 2.0.7

### Patch Changes

- [#5755](https://github.com/PostHog/posthog-js/pull/5755) [`89d7726`](https://github.com/PostHog/posthog-js/commit/89d7726384bf1f73ee186a9f91c6ea0c3d4295bf) Thanks [@marandaneto](https://github.com/marandaneto)! - Publish the 2.0.6 changes as 2.0.7 because npm does not allow 2.0.6 to be published again.
  (2026-11-16)

## 2.0.6

### Patch Changes

- [#5731](https://github.com/PostHog/posthog-js/pull/5731) [`cf11fc3`](https://github.com/PostHog/posthog-js/commit/cf11fc338e2c42717eb5403f634b77756354afc8) Thanks [@marandaneto](https://github.com/marandaneto)! - Prevent duplicate initial pageviews by skipping the route hook's initial call while preserving SDK pageleave and consent behavior.
  (2026-11-16)

- [#5731](https://github.com/PostHog/posthog-js/pull/5731) [`cf11fc3`](https://github.com/PostHog/posthog-js/commit/cf11fc338e2c42717eb5403f634b77756354afc8) Thanks [@marandaneto](https://github.com/marandaneto)! - Escape inline configuration so script-closing text in option values cannot break the generated page.
  (2026-11-16)

For release history before the monorepo migration, see the [standalone repository](https://github.com/PostHog/posthog-docusaurus).
