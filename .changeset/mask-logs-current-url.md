---
'posthog-js': patch
---

Mask personal data query params in the `url.full` attribute of captured logs when `mask_personal_data_properties` is on, including params listed in `custom_personal_data_properties`. Logs previously sent the page URL unmasked.
