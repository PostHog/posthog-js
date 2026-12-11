---
'@posthog/next': patch
---

Server clients from `createPostHog`, `PostHogProvider`, `onRequestError`, and `createPostHogSpanContext` no longer silently reuse a cached client for the same project token and host when the caller passes `beforeSend`, `privacyMode: true`, or `disabled: true` that the cached client lacks. These callers now get a separate `posthog-node` client, with its own queue and flush timer, plus a second flag definitions poller when `secretKey` is set. That client keeps the first client's `beforeSend`, `privacyMode`, and `disabled` protections. Callers without these options still reuse the existing client.
