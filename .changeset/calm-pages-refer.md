---
'posthog-js': patch
---

Respect the page's referrer policy, such as `no-referrer`, on Fetch requests while still omitting page paths and query strings from referrers. On `no-referrer` pages using a same-origin reverse proxy, session replay turns off if authorized domains are set, and the Support widget turns off if its Allowed domains are set, unless the proxy adds an `Origin` header with the site's origin.
