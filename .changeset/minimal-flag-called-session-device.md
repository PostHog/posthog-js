---
'@posthog/core': patch
'posthog-js': patch
'posthog-js-lite': patch
'posthog-react-native': patch
'posthog-node': patch
---

Keep the browser, OS, device type and viewport properties on minimal `$feature_flag_called` events from client SDKs, so a flag call that starts a session no longer blanks the session's initial device properties. Minimal events marked with `$is_server: true` drop `$current_url` and these device properties, because on a server they describe the backend request. posthog-node therefore strips them unless its `isServer` option is `false`. Minimal events from every SDK drop `$pathname`.
