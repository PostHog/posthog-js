---
'@posthog/browser-common': patch
'posthog-js': patch
---

Remove leftover product tours handling from survey event matching. `SurveyEventProperties.PRODUCT_TOUR_ID` and `RemoteConfig.productTours` are now deprecated.
