---
'posthog-js': patch
'@posthog/types': patch
---

Session replay masks the value of `ph-ignore-input` fields in snapshots, and masks inputs whose `autocomplete` is a password or a one-time code
