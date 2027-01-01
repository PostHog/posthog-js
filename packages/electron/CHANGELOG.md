# @posthog/electron

## 0.3.0

### Minor Changes

- [#6411](https://github.com/PostHog/posthog-js/pull/6411) [`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30) Thanks [@haacked](https://github.com/haacked)! - Keep the properties a project's test-account filter reads on minimal `$feature_flag_called` events, from the keep list in `/flags` responses and local-evaluation definitions.
  (2026-12-30)

### Patch Changes

- Updated dependencies [[`e37b5ad`](https://github.com/PostHog/posthog-js/commit/e37b5ad97d62ecd1162826c4a98f0858a5c68c30)]:
  - @posthog/core@1.75.0
  - @posthog/browser-common@0.17.0

## 0.2.1

### Patch Changes

- Updated dependencies [[`92fc4f9`](https://github.com/PostHog/posthog-js/commit/92fc4f98f6b7ee0149c39791918d91a603eca545), [`2b289ad`](https://github.com/PostHog/posthog-js/commit/2b289ad362ba8a7f6979cc6a758064a08a341e5e), [`38eeb14`](https://github.com/PostHog/posthog-js/commit/38eeb14fb09b294a06fe0677e200435bc624051e)]:
  - @posthog/browser-common@0.16.0
  - @posthog/core@1.72.0

## 0.2.0

### Minor Changes

- [#6042](https://github.com/PostHog/posthog-js/pull/6042) [`3f26c41`](https://github.com/PostHog/posthog-js/commit/3f26c4161ccf504221eb6461bde47453f6a47e6e) Thanks [@marandaneto](https://github.com/marandaneto)! - Require Node.js 22.22.0 or later. Node.js 20 is end-of-life and its OpenSSL 3.0 can't negotiate post-quantum (ML-KEM) TLS key exchange.
  (2026-12-04)

## 0.1.4

### Patch Changes

- Updated dependencies [[`f6e6c98`](https://github.com/PostHog/posthog-js/commit/f6e6c98dcf1b1c21ef8bda4e7cd0da286461967b), [`397d03c`](https://github.com/PostHog/posthog-js/commit/397d03c820c00beb478c2f764415fc623517d985), [`68ee603`](https://github.com/PostHog/posthog-js/commit/68ee603374f194b18dd5e124ec1540152eb55e5f), [`f78fc84`](https://github.com/PostHog/posthog-js/commit/f78fc84e6bf1e9690e301605c7bd9c3afb63b489), [`0dc4520`](https://github.com/PostHog/posthog-js/commit/0dc4520b0cb9ae05c081c41d6e51f6ab7caaf9a2), [`82658c3`](https://github.com/PostHog/posthog-js/commit/82658c3d5f82e6cb80f2a979f57d9cd8e1e34b59)]:
  - @posthog/browser-common@0.15.0
  - @posthog/core@1.69.7

## 0.1.3

### Patch Changes

- [#5967](https://github.com/PostHog/posthog-js/pull/5967) [`6483da7`](https://github.com/PostHog/posthog-js/commit/6483da7af64c116dfaa17bfbba497807241cd045) Thanks [@turnipdabeets](https://github.com/turnipdabeets)! - Store the session's last-activity timestamp at most once every 5 seconds instead of on every event or session id read, as the browser SDK does. posthog-js-lite writes to `localStorage` about half as often per captured event, and React Native no longer rewrites its persisted store each time `getSessionId()` is called. Sessions still expire on time.
  (2026-11-30)
- Updated dependencies [[`6483da7`](https://github.com/PostHog/posthog-js/commit/6483da7af64c116dfaa17bfbba497807241cd045)]:
  - @posthog/core@1.69.5

## 0.1.2

### Patch Changes

- Updated dependencies [[`6715a04`](https://github.com/PostHog/posthog-js/commit/6715a04401ec840ac78cc1998a1dfcce4bf0d906), [`c17ad19`](https://github.com/PostHog/posthog-js/commit/c17ad19fa3977385ac5c277769ab14e1dc8719e1)]:
  - @posthog/browser-common@0.14.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`54220f6`](https://github.com/PostHog/posthog-js/commit/54220f673c69fd4ff1b40cb7df61eea713a0032b)]:
  - @posthog/browser-common@0.13.0

## 0.1.0

Initial release of the Electron SDK for analytics, feature flags, and JavaScript error tracking.

### Minor Changes

- [#5821](https://github.com/PostHog/posthog-js/pull/5821) [`975b551`](https://github.com/PostHog/posthog-js/commit/975b55139eb5e5985462a1b4b2f2783aab61bace) Thanks [@marandaneto](https://github.com/marandaneto)! - Add opt-in `captureUnhandledRejections` for main-process unhandled promise rejections, and make `capture`, `screen` and `captureException` fire-and-forget.
  (2026-11-20)
