---
'@posthog/next': major
---

Align `PostHogPageView` and `PostHogProvider` client defaults with `posthog-js`: trigger `$pageview` on initial mount and pathname changes only (without refiring on query-only or hash-only updates), apply `mask_personal_data_properties` / `custom_personal_data_properties` and `disable_capture_url_hashes` to `$pageview` `$current_url`, and strip URL `#hash` fragments by default (override via `clientOptions={{ disable_capture_url_hashes: false }}`)
