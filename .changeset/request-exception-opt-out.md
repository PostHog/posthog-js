---
'posthog-node': patch
---

When a visitor's consent cookie opts out, the exception `createReactRouterErrorHandler` captures for their request carries no property from the active context or from `register()`, since any of those can name the visitor.
