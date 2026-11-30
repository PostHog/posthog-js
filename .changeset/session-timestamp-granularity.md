---
'@posthog/core': patch
'posthog-react-native': patch
'posthog-js-lite': patch
'@posthog/electron': patch
---

Store the session's last-activity timestamp at most once every 5 seconds instead of on every event or session id read, as the browser SDK does. posthog-js-lite writes to `localStorage` about half as often per captured event, and React Native no longer rewrites its persisted store each time `getSessionId()` is called. Sessions still expire on time.
