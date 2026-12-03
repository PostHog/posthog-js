---
'posthog-js': patch
---

Record deeply nested content in a same-origin iframe after a full snapshot. The recorder's 50-level DOM depth limit now counts from the iframe's own document, not from the top of the parent page.
