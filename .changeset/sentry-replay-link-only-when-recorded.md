---
'posthog-js': patch
---

fix(sentry): only add the PostHog recording URL to Sentry events once the session's recording has been sent, so sessions dropped for being below the minimum duration (or still buffering for triggers) no longer get a dead replay link
