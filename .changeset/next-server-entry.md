---
'@posthog/next': minor
---

Add `@posthog/next/server` subpath exporting `getServerPostHog`, `shutdownPostHog`, and `registerPostHog` for request-free server usage (such as `generateStaticParams`, `after()`, cron jobs, Edge routes, and standalone scripts). `getServerPostHog` accepts only a project selector (`{ projectToken? }`), lazily creates a default client when unregistered, and falls back to the sole registered project; `shutdownPostHog` drains and evicts cached clients while retaining `registerPostHog` configuration across recreation.
