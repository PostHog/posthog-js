---
'posthog-js': patch
'@posthog/browser-common': patch
'@posthog/browser': patch
---

Stop sending `$feature_flag_called` and `$experiment_exposure` when surveys and product tours check their linked, targeting and feature flags, and when session replay evaluates its linked flag or a trigger group flag. These internal reads no longer count users as exposed to an experiment on those flags. This reverts the replay flag read added in 1.458.0.
