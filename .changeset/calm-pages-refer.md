---
'posthog-js': patch
---

Respect the page's referrer policy, such as `no-referrer`, on Fetch requests while still omitting page paths and query strings from referrers.
