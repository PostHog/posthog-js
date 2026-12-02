---
'posthog-node': patch
---

Read person properties for person filters and person cohort leaves in group conditions during local flag evaluation, as `/flags` does, instead of the group's properties. A person condition in a group flag now also buckets by the distinct id (or `$device_id` for device bucketing) instead of the group key, as `/flags` does, so people in a partial rollout can move in or out of it.
