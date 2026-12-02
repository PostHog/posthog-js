---
'posthog-node': patch
---

Remove the `category` option from `posthog.emails.send()` code sends. Code-sent emails are staying strictly transactional, so message category support on code sends is reverted. `posthog-node@6.3.0` shipped it shortly before this decision while the server feature flag was disabled.
