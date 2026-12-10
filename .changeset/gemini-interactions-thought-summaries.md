---
'@posthog/ai': patch
---

Fix Gemini Interactions dropping thought summaries: `thought` steps are now captured as `reasoning` in `$ai_output_choices`, and streamed `thought_summary` deltas start `$ai_time_to_first_token`.
