---
'posthog-react-native': patch
---

Send `$feature_flag_called` for the session replay trigger group flags, once per flag key and value on each app launch however many groups name the flag, unless `sendFeatureFlagEvent` is off. A user whose SDK evaluates a group flag now counts as exposed to an experiment on that flag. Until `/flags` responds, the first report of a launch can carry a cached flag value.
