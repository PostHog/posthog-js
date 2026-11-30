---
'@posthog/mcp': minor
---

Tool calls from Claude, Cursor, and other `openai-mcp/` clients now take their session from the client's own conversation id in `params._meta`, so their calls stay grouped with conversation correlation turned off:

- `com.anthropic/session` from Claude (`User-Agent` `Claude-User` or `claude-code/…`, or client name `Anthropic/ClaudeAI` or `claude-code`).
- `gen_ai.conversation.id` from Cursor (`User-Agent` `Cursor/…`, or client name `Cursor` or `cursor-vscode`).
- `openai/session` from any `openai-mcp/` `User-Agent`, not only ChatGPT's. A request with that `User-Agent` and client name `codex-mcp-client` now reads `openai/session` instead of `sessionId`.

A call that carries one of these ids now gets no `conversation_id` block in its result, records `$mcp_session_source` as `client_metadata` with no `$mcp_conversation_id`, and leaves the id out of `$mcp_parameters`. Conversations in flight at upgrade start a new session. These clients still get a conversation handle on calls that carry no id.
