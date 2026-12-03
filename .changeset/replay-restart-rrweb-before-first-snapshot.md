---
'posthog-js': patch
---

Session replay restarts its recorder when rrweb stops recording before the first full snapshot, so the recording does not play back black.
