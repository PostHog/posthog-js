---
'posthog-js': patch
---

Apply only the canvas API's own methods and setters during canvas replay, and report recorded WebGL references to objects that replay never created. Load a recorded canvas image only for a command that replay applies, and limit how many frames the canvas preload decodes at once and keeps.
