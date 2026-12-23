---
'posthog-js': patch
---

Respect the page's referrer policy, such as `no-referrer`, on Fetch requests while still omitting page paths and query strings from referrers. On `no-referrer` pages using a same-origin reverse proxy, remote config requests carry neither `Referer` nor `Origin`, which disables session replay authorized domains and the Support widget's Allowed domains unless the proxy supplies an `Origin` header.
