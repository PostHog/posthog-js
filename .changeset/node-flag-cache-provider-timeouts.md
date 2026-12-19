---
'posthog-node': patch
---

Stop a flag definition cache provider call that never settles from halting flag polling, local evaluation or shutdown, and report malformed cached definitions instead of loading them.
