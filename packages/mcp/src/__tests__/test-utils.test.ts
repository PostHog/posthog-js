import { MCPAnalyticsEventType } from '../extensions/event-types'
import { McpEventSink } from '../extensions/sink'
import { EventCapture, fakePostHog, waitForCaptures } from './test-utils'

describe('waitForCaptures', () => {
  it('no longer waits on a hung capture once its EventCapture stops', async () => {
    const earlier = new EventCapture()
    await earlier.start()
    void new McpEventSink(fakePostHog()).capture(
      { eventType: MCPAnalyticsEventType.mcpToolsCall, sessionId: 'session-1', timestamp: new Date() },
      { enableExceptionAutocapture: false, beforeSend: () => new Promise(() => {}) }
    )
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
