---
'posthog-node': patch
---

Local evaluation no longer evaluates a config version 2 flag whose boolean default is null, or whose `gt`, `gte`, `lt` or `lte` filter holds a string that is not a finite decimal number, such as `"abc"` or `"Infinity"`. Such a flag falls back to a remote request, or has no value with `onlyEvaluateLocally`.
