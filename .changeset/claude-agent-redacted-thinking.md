---
'@posthog/ai': patch
---

The Claude Agent SDK integration now leaves `redacted_thinking` blocks out of `$ai_output_choices`, like the Anthropic integration, instead of recording them as a stringified `text` item.
