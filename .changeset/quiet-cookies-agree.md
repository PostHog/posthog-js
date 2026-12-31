---
'posthog-js': patch
---

fix: an opt-out is no longer ignored when `cross_subdomain_cookie` changed after the visitor's consent was stored in a cookie. Consent cookies stored at both scopes are now read as opted out if either one is an opt-out, and turning `cross_subdomain_cookie` on removes the host-only consent cookie it replaces.
