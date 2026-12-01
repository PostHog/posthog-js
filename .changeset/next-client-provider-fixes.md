---
'@posthog/next': patch
---

Block secret keys in `PostHogProvider` and `postHogMiddleware`, enable `$pageleave` when `PostHogPageView` is mounted, derive `ui_host` for relative proxy paths, and preserve `basePath` in `PostHogPageView`
