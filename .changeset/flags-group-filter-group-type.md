---
'posthog-node': patch
---

Read a group filter of another group type from that group type's properties and known-absent keys in local flag evaluation, and treat a group filter without `group_type_index` in a person condition as unsupported, as the flags service does.
