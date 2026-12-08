---
'posthog-js': minor
'@posthog/browser-common': minor
---

Send `$feature_flag_called` when session replay evaluates its linked flag or a trigger group flag, so the flag's Usage tab counts replay reads. This can count users as exposed to an experiment on that flag. Versions before 1.417.0 that load the unversioned recorder from the PostHog CDN also send these events without upgrading.
