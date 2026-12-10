---
'@posthog/core': patch
'posthog-react-native': patch
---

Drop a group type's cached flag properties when `group()` or `groups()` replaces its key, so flags are not evaluated for the new group with the old group's properties.
