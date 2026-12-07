---
'posthog-node': patch
---

When a visitor's consent cookie opts out, the exception `createReactRouterErrorHandler` captures for their request carries no property from the active context or from `register()`, and no trace or span ID from the active span, since any of those can identify the visitor.
