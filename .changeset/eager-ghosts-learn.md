---
'posthog-js': patch
---

Fix scroll depth (`$prev_pageview_max_scroll*` and `$prev_pageview_max_content*`) taking the previous page's values in Next.js Pages Router apps and any router that calls `pushState` before rendering the new page. These metrics will drop after upgrading: the old values were inflated, so this is a correction, not a regression.
