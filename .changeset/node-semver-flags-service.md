---
'@posthog/core': minor
'posthog-node': patch
---

Local evaluation of `semver_*` feature flag filters now matches `/flags`. Pre-release and build suffixes are no longer ignored, leading zeros are accepted (`3.08`), and a property that is not a version, such as `1.2.3.4` or `V1.2.3`, does not match, without a `/flags` request.
