---
'posthog-react-native': patch
---

Stop sending `$feature_flag_called` when session replay evaluates its linked flag (`linkedFlag`) or a trigger group flag. These internal reads no longer count users as exposed to an experiment on those flags. This reverts the replay flag report added in the previous release.
