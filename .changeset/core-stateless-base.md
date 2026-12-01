---
'@posthog/core': minor
---

Add `PostHogCoreStatelessBase`, the stateless client core without the deprecated `apiKey` getter. `PostHogCoreBase` now extends it, and `PostHogCore` and `PostHogCoreStateless` keep `apiKey`. `PostHogCore` is no longer a subclass of `PostHogCoreStateless`
