---
'posthog-js': patch
---

Resolve relative CSS `url()` paths correctly when they climb above the site root (for example `../images/a.jpg` on `/sign-in`) or the page URL has a `/` in its query, so those images load in session replays.
