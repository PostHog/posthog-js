---
'posthog-node': patch
---

Local evaluation again accepts a group key that is an object with a `toJSON` method, such as a MongoDB `ObjectId`, and uses its JSON text. Since 6.4.0, flags that target groups were `false` for such a key, without a request to PostHog. Until you upgrade, pass the key as text, for example `id.toString()`.
