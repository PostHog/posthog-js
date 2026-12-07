---
'posthog-react-native': minor
---

Send `$feature_flag_called` for the session replay trigger group flags, once per flag key and value on each app launch however many groups name the flag, unless `sendFeatureFlagEvent` is off. A user whose SDK evaluates a group flag now counts as exposed to an experiment on that flag. Until `/flags` responds, the first report of a launch can carry a cached flag value.

The session replay linked flag (`linkedFlag`) is now reported as called by the JavaScript layer too, `false` included, while session replay is enabled. Until the app runs native SDK versions in which the embedded native SDK skips its own linked flag report under React Native, both the JavaScript layer and the native SDK report it, so the flag gets two `$feature_flag_called` events, one per layer.
