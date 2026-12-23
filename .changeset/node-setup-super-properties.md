---
'posthog-node': minor
---

Add a `superProperties` option: properties that every event carries from the moment the client is created. A later `register()` overrides them, `unregister()` removes them, and values set on the event or in context win.
