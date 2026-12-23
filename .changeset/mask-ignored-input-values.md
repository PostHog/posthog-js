---
'posthog-js': patch
'@posthog/browser': patch
'@posthog/browser-common': patch
'@posthog/types': patch
---

Session replay masks the value of `ph-ignore-input` fields in snapshots, and masks inputs whose `autocomplete` is a password or a one-time code. Snapshots mask the default value of a masked field that was cleared. Picking a radio button no longer records the values of blocked ones in its group
