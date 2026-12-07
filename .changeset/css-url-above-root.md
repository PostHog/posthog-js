---
'posthog-js': patch
---

Keep the host in relative CSS `url()` paths that climb above the site root (for example `../images/a.jpg` on `/sign-in`), so those images load in session replays.
