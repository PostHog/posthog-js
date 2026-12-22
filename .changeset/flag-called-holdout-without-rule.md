---
'@posthog/browser-common': patch
'posthog-js': patch
---

Stop sending `$feature_flag_rule_id` and `$feature_flag_rule_type` on `$feature_flag_called` for a user held out of a config version 2 flag, because the holdout belongs to the flag and not to a rule.
