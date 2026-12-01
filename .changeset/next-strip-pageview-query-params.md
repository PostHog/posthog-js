---
'@posthog/next': major
---

Omit URL query parameters from `PostHogPageView` `$current_url` by default and skip firing `$pageview` on query-only navigations (opt in with `<PostHogPageView captureQueryParams />`)
