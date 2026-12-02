---
'posthog-js': patch
'@posthog/browser-common': patch
---

Send `$feature_flag_called` when a session replay linked flag or trigger group flag is evaluated, so the flag's Usage tab counts replay reads. This adds one event per identity and flag value, plus `$experiment_exposure` when the flag's stored config version 2 result is a variant assigned by an experiment rule (reason `experiment_split`), once per assignment, so a user whose browser evaluates the linked flag counts as exposed to that experiment.
