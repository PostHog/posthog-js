import { MCPAnalyticsEventType } from '../extensions/event-types'
import { McpEventSink } from '../extensions/sink'
import type { McpEvent } from '../types'
import { EventCapture, fakePostHog, nextTurn, waitForCaptures } from './test-utils'

const toolCall = (): McpEvent => ({
  eventType: MCPAnalyticsEventType.mcpToolsCall,
  sessionId: 'session-1',
  timestamp: new Date(),
})

describe('waitForCaptures', () => {
  it('resolves only once a capture still in the pipeline reaches the sink', async () => {
    const capture = new EventCapture()
    await capture.start()
    try {
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      void new McpEventSink(fakePostHog()).capture(toolCall(), {
        enableExceptionAutocapture: false,
        beforeSend: async (event) => {
          await gate
          return event
        },
      })
      let settled = false
      const waiting = waitForCaptures().then(() => {
        settled = true
      })

      await nextTurn()
      expect(settled).toBe(false)

      release()
      await waiting
      expect(capture.findCapturesByEvent('$mcp_tool_call')).toHaveLength(1)
    } finally {
      await capture.stop()
    }
  })

  it('isolates a later EventCapture when an earlier one ends without stop()', async () => {
    const originalCapture = McpEventSink.prototype.capture

    const earlier = new EventCapture()
    await earlier.start()
    void new McpEventSink(fakePostHog()).capture(toolCall(), {
      enableExceptionAutocapture: false,
      beforeSend: () => new Promise(() => {}),
    })

    const later = new EventCapture()
    await later.start()
    try {
      void new McpEventSink(fakePostHog()).capture(toolCall(), { enableExceptionAutocapture: false })
      await expect(waitForCaptures()).resolves.toBeUndefined()
      expect(later.findCapturesByEvent('$mcp_tool_call')).toHaveLength(1)
    } finally {
      await later.stop()
    }

    expect(McpEventSink.prototype.capture).toBe(originalCapture)
  })

  it('no longer waits on a hung capture once its EventCapture stops', async () => {
    const earlier = new EventCapture()
    await earlier.start()
    void new McpEventSink(fakePostHog()).capture(toolCall(), {
      enableExceptionAutocapture: false,
      beforeSend: () => new Promise(() => {}),
    })
    await earlier.stop()

    const later = new EventCapture()
    await later.start()
    try {
      await expect(waitForCaptures()).resolves.toBeUndefined()
    } finally {
      await later.stop()
    }
  })
})
