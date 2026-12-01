---
'@posthog/core': patch
'posthog-js': patch
'posthog-js-lite': patch
'posthog-react-native': patch
---

Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events, so a flag call that starts a session no longer blanks the session's initial device properties.
