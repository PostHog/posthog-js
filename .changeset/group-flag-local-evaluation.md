---
'posthog-node': minor
---

Evaluate config version 2 flags that are assigned by a group type locally, instead of with a `/flags` request on every read. An event captured with `sendFeatureFlags` gets the value that a local read of such a flag gives. For a version 1 flag, the event can change only if the flag filters on `$group_key` and the group key is not a non-empty string or a safe integer, for example `null` or a database ID object.
