import type { JsonRecord } from '../types'

/**
 * MCP Tasks (`io.modelcontextprotocol/tasks`, plus the 2025-11-25
 * `CreateTaskResult` shape). A tool returning a task handle has not finished
 * yet: it emits `$mcp_task_created` (without `taskId`, which is server state)
 * rather than `$mcp_tool_call`.
 */

function isRecord(value: unknown): value is JsonRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Whether `result` is a task handle:
 * - 2026-07-28: `{ resultType: 'task', ... }`
 * - 2025-11-25 `CreateTaskResult`: `{ task: { taskId: string, ... } }` with no `content`
 *
 * Never throws.
 */
export function isTaskResult(result: unknown): boolean {
  try {
    if (!isRecord(result)) {
      return false
    }
    if (result.resultType === 'task') {
      return true
    }
    const noContent = result.content === undefined || (Array.isArray(result.content) && result.content.length === 0)
    return noContent && isRecord(result.task) && typeof result.task.taskId === 'string'
  } catch {
    return false
  }
}
