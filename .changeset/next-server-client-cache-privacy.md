---
'@posthog/next': patch
---

Server clients from `createPostHog`, `PostHogProvider`, `onRequestError`, and `createPostHogSpanContext` no longer silently reuse a cached client for the same project token and host when the caller passes `beforeSend`, `privacyMode: true`, `disabled: true`, or `defaultOptIn: false` that the cached client lacks. These callers now get a separate `posthog-node` client, with its own queue and flush timer, plus a second flag definitions poller when `secretKey` is set. That client keeps the first client's `beforeSend`, `privacyMode`, `disabled`, and `defaultOptIn: false` protections. Callers without these options still reuse the existing client.
