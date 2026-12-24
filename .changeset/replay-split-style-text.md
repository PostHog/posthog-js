---
'posthog-js': patch
---

Keep `@media` and `@layer` rules in place in replays when a long `<style>` element was recorded as several text nodes, as iOS Safari does.
