---
'@posthog/core': patch
'posthog-js': patch
'posthog-js-lite': patch
'posthog-react-native': patch
'posthog-node': patch
---

Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events from client SDKs, so a flag call that starts a session no longer blanks the session's initial device properties. posthog-node strips `$current_url` and these device properties from minimal events, because on a server they describe the backend request. Minimal events from every SDK drop `$pathname`.
