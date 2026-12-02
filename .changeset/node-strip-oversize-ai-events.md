---
'posthog-node': minor
---

Send an AI event captured with `captureAi()` whose properties are over the size limit without its heavy properties (`$ai_input`, `$ai_output`, `$ai_output_choices`, `$ai_input_state`, `$ai_output_state`, `$ai_tools`) instead of dropping it. The event gets `$ai_content_removal_reason` and `$ai_event_bytes_before_removal`, and a warning names it and its sizes. An event still over the limit is dropped as before.
