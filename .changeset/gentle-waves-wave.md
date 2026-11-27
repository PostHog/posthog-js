---
'posthog-react-native': patch
---

Send `$feature_flag_called` for the session replay trigger group flags, once per flag. A user whose SDK evaluates a group flag now counts as exposed to an experiment on that flag.
