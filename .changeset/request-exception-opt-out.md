---
'posthog-node': patch
---

When a visitor's consent cookie opts out, the exception `createReactRouterErrorHandler` captures for their request takes no property or option from the active context, `register()` or `registerOptions()`, and no trace or span ID from the active span, since any of those can identify the visitor.
