---
'@posthog/core': patch
'posthog-js': patch
'posthog-js-lite': patch
'posthog-react-native': patch
'posthog-node': patch
---

Keep `$ip`, `$cookieless_mode`, `$raw_user_agent`, `$host`, `$timezone` and `$cookieless_extra` on minimal `$feature_flag_called` events, so cookieless ingestion no longer drops them and posthog-node keeps the visitor IP its framework integrations attach.
