---
'@posthog/convex': patch
---

Fix local evaluation throwing when a group is passed without its properties, match `$group_key` conditions against the supplied group key, and treat an empty or invalid group key as no group.
