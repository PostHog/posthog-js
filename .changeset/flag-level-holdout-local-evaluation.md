---
'posthog-node': patch
---

Local evaluation of config version 2 flags reads the holdout from the flag instead of from an experiment rule, and checks it before every rule. A held-out user gets the flag's default value even when a rule needs a person property the call did not pass, and `$feature_flag_called` then names no rule. A flag that still has a holdout on a rule falls back to a `/flags` request, or is unresolved with the reason `unsupported_definition` when `onlyEvaluateLocally` is set.
