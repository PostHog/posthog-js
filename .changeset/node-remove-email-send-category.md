---
'posthog-node': patch
---

Deprecate the `category` option of `posthog.emails.send()`. Code-sent emails are staying strictly transactional, and the server feature flag for categories on code sends is off. A send that sets `category` is now refused with `invalid_form` before any request and never sends the field; send marketing email through a PostHog workflow. Sends without `category` are unchanged.
