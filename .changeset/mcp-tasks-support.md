---
'@posthog/mcp': minor
---

Suppress `$mcp_tool_call` on MCP task handles (`resultType: "task"` and 2025-11-25 `CreateTaskResult`), emit `$mcp_task_created` without `taskId`, and add `isTask` / `captureTaskCreated()` to `PostHogMCP`.
