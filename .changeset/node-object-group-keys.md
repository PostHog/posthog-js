---
'posthog-node': patch
---

Local evaluation again accepts a group key that is an object, such as a MongoDB `ObjectId`, and uses the text that a request sends for it. Since 6.4.0, flags that target groups were `false` for such a key, without a request to PostHog. A `BigInt` key now also counts as its text. Before, some reads with a `BigInt` key threw an error. Until you upgrade, pass the key as text, for example `id.toString()`.
