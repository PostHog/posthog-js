---
'posthog-js': patch
---

Apply only the canvas API's own methods and setters during canvas replay, and report recorded WebGL references to objects that replay never created.
