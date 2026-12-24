---
'posthog-js': minor
'@posthog/types': patch
---

Reduce bundle size by loading extension script hashes on demand; `require_subresource_integrity` now also loads `/static/<version>/extension-integrity.js`
