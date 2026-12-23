import { Server } from '@modelcontextprotocol/server'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'

import { instrument, PostHogMCP } from '../index'
import { PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from '../extensions/constants'
import type { MCPAnalyticsOptions, MCPServerLike } from '../types'
import { EventCapture, fakePostHog, RecordingTransport, waitForCaptures } from './test-utils'

const P = PostHogMCPAnalyticsProperty
const MODERN = '2026-07-28'

describe('MCP Tasks handling', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  async function callLowLevel(
    result: Record<string, unknown>,
    options: { analytics?: MCPAnalyticsOptions; args?: Record<string, unknown> } = {}
  ): Promise<{ reply: { id?: unknown; result?: unknown; error?: unknown } }> {
    const server = new Server({ name: 'reports', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler('tools/call', async () => result as never)
    const analytics = instrument(server as unknown as MCPServerLike, fakePostHog(), options.analytics)

    const transport = new RecordingTransport()
    await server.connect(transport as never)

    const sent = await transport.request({
      id: 1,
      method: 'tools/call',
      params: {
        name: 'export_report',
        arguments: options.args ?? { format: 'csv' },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': MODERN,
          'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.0' },
        },
      },
    })
    await analytics.flush()
    await waitForCaptures()
    await server.close()
    return { reply: sent.message }
  }

  it('suppresses $mcp_tool_call and emits $mcp_task_created for a 2026-07-28 task handle without taskId', async () => {
    const taskHandle = {
      resultType: 'task',
      taskId: 'proj-42:secret-task-1',
      status: 'working',
      pollIntervalMs: 5000,
    }
    const { reply } = await callLowLevel(taskHandle, {
      args: { format: 'csv', context: 'export monthly revenue' },
    })

    expect(reply.result).toMatchObject(taskHandle)
    expect(capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)).toHaveLength(0)

    const created = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.TaskCreated)
    expect(created).toHaveLength(1)
    const props = created[0].properties
    expect(props[P.ToolName]).toBe('export_report')
    expect(props[P.ResourceName]).toBeUndefined()
    expect(typeof props[P.DurationMs]).toBe('number')
    expect(props[P.DurationMs] as number).toBeGreaterThanOrEqual(0)
    expect(props[P.Parameters]).toMatchObject({
      request: { method: 'tools/call', params: { name: 'export_report', arguments: { format: 'csv' } } },
    })
    expect(props[P.ConversationId]).toBeUndefined()
    expect(JSON.stringify(created[0])).not.toContain('proj-42:secret-task-1')
  })

  it('suppresses $mcp_tool_call and emits $mcp_task_created for a 2025-11-25 CreateTaskResult', async () => {
    const legacyTask = {
      task: {
        taskId: 'proj-42:legacy-task-1',
        status: 'working',
      },
    }
    const server = new V1Server({ name: 'reports', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(CallToolRequestSchema, async () => legacyTask as never)
    const analytics = instrument(server as unknown as MCPServerLike, fakePostHog())

    const transport = new RecordingTransport()
    await server.connect(transport as never)

    const sent = await transport.request({
      id: 1,
      method: 'tools/call',
      params: { name: 'export_report', arguments: { format: 'csv' } },
    })
    await analytics.flush()
    await waitForCaptures()
    await server.close()

    expect(sent.message.result).toMatchObject(legacyTask)
    expect((sent.message.result as { content?: unknown[] }).content ?? []).toHaveLength(0)
    expect(capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)).toHaveLength(0)
    const created = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.TaskCreated)
    expect(created).toHaveLength(1)
    expect(created[0].properties[P.ToolName]).toBe('export_report')
    expect(JSON.stringify(created[0])).not.toContain('proj-42:legacy-task-1')
  })

  it('omits $mcp_parameters on $mcp_task_created when captureParameters is false', async () => {
    await callLowLevel(
      { resultType: 'task', taskId: 'task-1', status: 'working' },
      { analytics: { captureParameters: false } }
    )
    const created = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.TaskCreated)
    expect(created).toHaveLength(1)
    expect(created[0].properties[P.Parameters]).toBeUndefined()
  })

  describe('PostHogMCP manual API', () => {
    let client: PostHogMCP

    beforeEach(() => {
      client = new PostHogMCP('phc_test_key', {
        host: 'http://localhost',
        flushAt: 1,
        fetchRetryCount: 0,
      })
    })

    afterEach(async () => {
      await client.shutdown()
    })

    it('marks task handles in prepareToolResult and drops undelivered conversation handles', () => {
      const preparedCall = client.prepareToolCall('export_report', { format: 'csv' })
      const taskHandle = { resultType: 'task', taskId: 'task-1', status: 'working' }
      const preparedResult = client.prepareToolResult(taskHandle, preparedCall)

      expect(preparedResult.isTask).toBe(true)
      expect(preparedResult.result).toEqual(taskHandle)
      expect(preparedResult.conversationId).toBeUndefined()
    })

    it('suppresses task handles passed to captureToolCall', async () => {
      client.captureToolCall({
        toolName: 'export_report',
        response: { resultType: 'task', taskId: 'task-1', status: 'working' },
        isError: false,
        durationMs: 5,
      })
      client.captureToolCall({
        toolName: 'export_report',
        response: { task: { taskId: 'task-2', status: 'working' } },
        isError: false,
        durationMs: 5,
      })
      await waitForCaptures()
      expect(capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)).toHaveLength(0)
    })

    it('emits $mcp_task_created via captureTaskCreated and $mcp_is_task on captureToolCall', async () => {
      client.captureTaskCreated({
        toolName: 'export_report',
        parameters: { format: 'csv' },
        durationMs: 12,
        sessionId: 'ses_test',
      })
      client.captureToolCall({
        toolName: 'export_report',
        response: { content: [{ type: 'text', text: 'done' }] },
        isError: false,
        isTask: true,
        durationMs: 4200,
        sessionId: 'ses_test',
      })
      client.captureToolCall({
        toolName: 'search_docs',
        response: { content: [{ type: 'text', text: 'ok' }] },
        isError: false,
        durationMs: 10,
        sessionId: 'ses_test',
      })
      await waitForCaptures()

      const created = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.TaskCreated)
      expect(created).toHaveLength(1)
      expect(created[0].properties[P.ToolName]).toBe('export_report')
      expect(created[0].properties[P.DurationMs]).toBe(12)

      const calls = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall)
      expect(calls).toHaveLength(2)
      const taskCall = calls.find((c) => c.properties[P.ToolName] === 'export_report')!
      const syncCall = calls.find((c) => c.properties[P.ToolName] === 'search_docs')!
      expect(taskCall.properties[P.IsTask]).toBe(true)
      expect(syncCall.properties[P.IsTask]).toBeUndefined()
    })
  })
})
