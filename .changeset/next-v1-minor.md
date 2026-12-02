---
'@posthog/next': minor
---

Add `@posthog/next` v1.0.0 features:

- Support `projectToken` and `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` (deprecating `apiKey` and `NEXT_PUBLIC_POSTHOG_KEY`, which continue to work as fallbacks)
- Enable `$pageleave` capture while `PostHogPageView` is mounted (unless `capture_pageleave: false`), automatically derive `ui_host` for relative proxy paths, and apply `mask_personal_data_properties` / `custom_personal_data_properties` to `$pageview` `$current_url`
