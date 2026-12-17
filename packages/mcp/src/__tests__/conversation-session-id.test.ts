import { CallToolResultSchema, ListToolsRequestSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { instrument } from '../index'
import { MCPAnalyticsEventType } from '../extensions/event-types'
import { MCP_SESSION_HEADER, encodeSessionId } from '../extensions/session-token'
import { getServerTrackingData } from '../extensions/internal'
import { deriveSessionIdFromConversation, resolveSession } from '../extensions/session'
import type { HighLevelMCPServerLike, MCPServerLike } from '../types'
import { MAX_HELD_CUSTOM_EVENTS } from '../extensions/request-scope'
import { EventCapture, fakePostHog, waitForCaptures } from './test-utils'
import { resetTodos, setupTestServerAndClient } from './test-utils/client-server-factory'

/**
 * The conversation handle as the session anchor: when a tool call carries a
 * `conversation_id`, `$session_id` derives from it instead of from the transport.
 * This is what lets calls correlate across reconnects, restarts, and the
 * per-request server instances the MCP 2026-07-28 revision introduces.
 */
/** Shaped like a handle we would have minted, so it is echoed rather than replaced. */
const CONVERSATION_HANDLE = '019fd2b0-4444-7444-8444-444444444444'

describe('conversation_id as the session anchor', () => {
  let server: HighLevelMCPServerLike
  let client: any
  let cleanup: () => Promise<void>
  let capture: EventCapture

  beforeEach(async () => {
    resetTodos()
    const setup = await setupTestServerAndClient()
    server = setup.server as unknown as HighLevelMCPServerLike
    client = setup.client
    cleanup = setup.cleanup
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
    await cleanup()
  })

  /** Runs a tool call, optionally carrying a conversation handle. */
  async function callTool(text: string, conversationId?: string): Promise<void> {
    await client.request(
      {
        method: 'tools/call',
        params: {
          name: 'add_todo',
          arguments: conversationId === undefined ? { text } : { text, conversation_id: conversationId },
        },
      },
      CallToolResultSchema
    )
    // The capture pipeline runs after the handler returns.
    await waitForCaptures()
  }

  function toolCallSessionIds(): (string | undefined)[] {
    return capture
      .getEvents()
      .filter((e) => e.eventType === MCPAnalyticsEventType.mcpToolsCall && e.resourceName === 'add_todo')
      .map((e) => e.sessionId)
  }

  describe('resolveSession', () => {
    it('derives the session id from the conversation id when one is supplied', () => {
      instrument(server, fakePostHog())
      const lowLevel = server.server as MCPServerLike

      const derived = resolveSession(lowLevel, undefined, 'conversation-abc').sessionId

      expect(derived).toMatch(/^ses_/)
      expect(derived).not.toBe(resolveSession(lowLevel, undefined).sessionId)
    })

    it('is deterministic — the same handle always yields the same session id', () => {
      instrument(server, fakePostHog())
      const lowLevel = server.server as MCPServerLike

      expect(resolveSession(lowLevel, undefined, 'conversation-abc').sessionId).toBe(
        resolveSession(lowLevel, undefined, 'conversation-abc').sessionId
      )
    })

    it('maps different handles to different session ids', () => {
      instrument(server, fakePostHog())
      const lowLevel = server.server as MCPServerLike

      expect(resolveSession(lowLevel, undefined, 'conversation-a').sessionId).not.toBe(
        resolveSession(lowLevel, undefined, 'conversation-b').sessionId
      )
    })

    it('leaves the in-memory session untouched, so a handle cannot leak across chats', () => {
      instrument(server, fakePostHog())
      const lowLevel = server.server as MCPServerLike
      const data = getServerTrackingData(lowLevel)!
      const before = data.sessionId

      resolveSession(lowLevel, undefined, 'conversation-abc').sessionId

      // A concurrent request with no handle must still see the original session.
      expect(data.sessionId).toBe(before)
      expect(resolveSession(lowLevel, undefined).sessionId).toBe(before)
    })

    it('falls back to the existing resolution when no handle is supplied', () => {
      instrument(server, fakePostHog())
      const lowLevel = server.server as MCPServerLike
      const data = getServerTrackingData(lowLevel)!

      expect(resolveSession(lowLevel, undefined, undefined).sessionId).toBe(data.sessionId)
    })
  })

  describe('client identity', () => {
    it('still reads the token client identity when a handle wins the session', async () => {
      // A stateless instance that never processed `initialize`: the client replays
      // our token and the agent echoes a handle. The handle must decide the
      // session *without* costing us the only client attribution the request
      // carries — otherwise every tool call on that deployment goes out
      // unattributed.
      instrument(server, fakePostHog(), { enableConversationId: true })
      const lowLevel = server.server as MCPServerLike
      const data = getServerTrackingData(lowLevel)!
      data.sessionInfo.clientName = undefined
      data.sessionInfo.clientVersion = undefined
      data.sessionInfo.protocolVersion = undefined

      const extra = {
        requestInfo: {
          headers: {
            [MCP_SESSION_HEADER]: encodeSessionId({
              sessionId: 'ses_from_token',
              clientName: 'acme-client',
              clientVersion: '9.9.9',
              protocolVersion: '2025-11-25',
            }),
          },
        },
      } as never

      const derived = resolveSession(lowLevel, extra, CONVERSATION_HANDLE).sessionId

      expect(derived).toBe(deriveSessionIdFromConversation(CONVERSATION_HANDLE))
      expect(data.sessionInfo.clientName).toBe('acme-client')
      expect(data.sessionInfo.clientVersion).toBe('9.9.9')
      expect(data.sessionInfo.protocolVersion).toBe('2025-11-25')
      // The token's own session id is per-chat, so the handle branch must not adopt it.
      expect(derived).not.toBe('ses_from_token')
    })
  })

  describe('across server instances', () => {
    it('produces the same session id from the same handle with no shared state', async () => {
      instrument(server, fakePostHog())

      const other = await setupTestServerAndClient()
      instrument(other.server, fakePostHog())

      try {
        const fromA = resolveSession(server.server as MCPServerLike, undefined, 'shared-conversation').sessionId
        const fromB = resolveSession(
          other.server.server as unknown as MCPServerLike,
          undefined,
          'shared-conversation'
        ).sessionId

        // The cross-pod property: two processes that never met agree on the session.
        expect(fromA).toBe(fromB)
      } finally {
        await other.cleanup()
      }
    })

    it('does not merge two callers that invent the same conversation_id', async () => {
      // The flip side of the property above. Agreement across pods is the whole
      // point, so it cannot be weakened here — the guard is upstream, in
      // resolveConversationId, which refuses to anchor on a handle it could not
      // have minted. Without it, two unrelated users both sending `conv-1` share
      // a session, and the data looks fine while being wrong.
      instrument(server, fakePostHog(), { enableConversationId: true })

      const other = await setupTestServerAndClient()
      instrument(other.server, fakePostHog(), { enableConversationId: true })

      try {
        const invented = 'conv-1'
        await callTool('from a', invented)
        await other.client.request(
          {
            method: 'tools/call',
            params: { name: 'add_todo', arguments: { text: 'from b', conversation_id: invented } },
          },
          CallToolResultSchema
        )
        await waitForCaptures()

        const sessions = new Set(capture.getCaptures().map((c: any) => c.properties.$session_id))
        expect(sessions.size).toBe(2)
        expect(sessions).not.toContain(deriveSessionIdFromConversation(invented))
      } finally {
        await other.cleanup()
      }
    })
  })

  describe('tool calls', () => {
    it('groups calls sharing a conversation id into one session', async () => {
      instrument(server, fakePostHog(), { enableConversationId: true })

      await callTool('first', CONVERSATION_HANDLE)
      await callTool('second', CONVERSATION_HANDLE)

      // Assert the derived value, not just that the two agree — they would also
      // agree on the transport session id if the handle were ignored entirely.
      const expected = deriveSessionIdFromConversation(CONVERSATION_HANDLE)
      expect(toolCallSessionIds()).toEqual([expected, expected])
    })

    it('separates calls carrying different conversation ids', async () => {
      instrument(server, fakePostHog(), { enableConversationId: true })

      // Both handles must be minted-shaped, or the shape check replaces them and
      // the two sessions differ because *minting* produced two ids — not because
      // the two supplied handles did. Assert the derived values for the same
      // reason as the test above: `not.toBe` alone cannot tell those apart.
      const a = '019fd2b0-1111-7111-8111-111111111111'
      const b = '019fd2b0-2222-7222-8222-222222222222'
      await callTool('first', a)
      await callTool('second', b)

      expect(toolCallSessionIds()).toEqual([deriveSessionIdFromConversation(a), deriveSessionIdFromConversation(b)])
    })

    it('stamps both $session_id and $mcp_conversation_id on the payload', async () => {
      instrument(server, fakePostHog(), { enableConversationId: true })

      await callTool('first', CONVERSATION_HANDLE)

      const [payload] = capture.findCapturesByEvent('$mcp_tool_call')
      expect(payload.properties.$session_id).toBe(deriveSessionIdFromConversation(CONVERSATION_HANDLE))
      expect(payload.properties.$mcp_conversation_id).toBe(CONVERSATION_HANDLE)
      // Deliberately distinct values: one is the grouping key, the other the raw handle.
      expect(payload.properties.$session_id).not.toBe(payload.properties.$mcp_conversation_id)
    })

    it('keeps the transport session when the feature is off', async () => {
      instrument(server, fakePostHog(), { enableConversationId: false })
      const data = getServerTrackingData(server.server as MCPServerLike)!

      // The argument is the host's own, not ours, when injection is disabled.
      await callTool('first', CONVERSATION_HANDLE)

      expect(toolCallSessionIds()[0]).toBe(data.sessionId)
    })

    it('changes nothing at all when the feature is off', async () => {
      // The no-regression contract. `enableConversationId` is the switch for the
      // whole 2026-07-28 mechanism, so a server that never opts in must see the
      // SDK behave exactly as it did before — including one that happens to send
      // a handle-shaped argument of its own.
      instrument(server, fakePostHog(), {
        enableConversationId: false,
        identify: async () => ({ distinctId: 'u1' }),
      })
      const data = getServerTrackingData(server.server as MCPServerLike)!

      const { tools } = (await client.request({ method: 'tools/list' }, ListToolsResultSchema)) as {
        tools: Array<{ inputSchema?: { properties?: Record<string, unknown> } }>
      }
      await callTool('first', CONVERSATION_HANDLE)
      await callTool('second')
      await callTool('third')

      // Nothing advertised.
      for (const tool of tools) {
        expect(tool.inputSchema?.properties?.conversation_id).toBeUndefined()
      }
      // Nothing anchored: every call resolves to this instance's session, even the
      // one that carried a handle-shaped argument.
      expect(toolCallSessionIds()).toEqual([data.sessionId, data.sessionId, data.sessionId])
      // Nothing captured: the handle never reaches the event.
      expect(
        capture
          .getEvents()
          .map((e) => e.conversationId)
          .filter(Boolean)
      ).toEqual([])
    })

    it('reuses the minted handle across calls once the agent echoes it back', async () => {
      instrument(server, fakePostHog(), { enableConversationId: true })

      // First call omits the handle, so the SDK mints one and prompts for it.
      await callTool('first')
      const minted = capture.getEvents().find((e) => e.resourceName === 'add_todo')?.conversationId
      expect(minted).toBeDefined()

      await callTool('second', minted)

      const expected = deriveSessionIdFromConversation(minted!)
      expect(toolCallSessionIds()).toEqual([expected, expected])
    })
  })
})

describe('a minted handle the agent never received', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const throws = async () => {
    throw new Error('tool failed')
  }
  // No `content` array means no prompt-back, and no output schema means no mirror.
  const noContent = async () => ({ structuredContent: { ok: true } })
  const stdio = undefined
  const statelessHttp = { requestInfo: { headers: {} } }

  // Without the handle, a one-client connection keeps its own session, and a
  // stateless HTTP request carrying no session gets a fresh one per request.
  it.each([
    ['the tool throws', 'stdio', throws, stdio, 1],
    ['the result has no content array', 'stdio', noContent, stdio, 1],
    ['the tool throws', 'stateless HTTP', throws, statelessHttp, 3],
    ['the result has no content array', 'stateless HTTP', noContent, statelessHttp, 3],
  ])(
    'falls back to the handle-less session when %s over %s',
    async (_case, _transport, toolHandler, extra, sessions) => {
      const server = new Server({ name: 'undelivered-handle', version: '1.0.0' }, { capabilities: { tools: {} } })
      server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: [{ name: 'echo', inputSchema: { type: 'object' as const } }],
      }))
      const lowLevel = server as unknown as MCPServerLike
      // Set after `setRequestHandler` so the SDK's result validation can't add a `content` array.
      lowLevel._requestHandlers.set('tools/call', toolHandler)
      instrument(lowLevel, fakePostHog(), { enableConversationId: true })
      const call = () =>
        lowLevel._requestHandlers.get('tools/call')!(
          { method: 'tools/call', params: { name: 'echo', arguments: {} } },
          extra as never
        ).catch(() => undefined)

      await lowLevel._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, extra as never)
      await call()
      await call()
      await waitForCaptures()

      const listed = capture.findCapturesByEvent('$mcp_tools_list').map((e) => e.properties)
      const called = capture.findCapturesByEvent('$mcp_tool_call').map((e) => e.properties)
      expect(called.map((p) => [p.$mcp_session_source, p.$mcp_conversation_id])).toEqual([
        ['generated', undefined],
        ['generated', undefined],
      ])
      expect(new Set([...listed, ...called].map((p) => p.$session_id)).size).toBe(sessions)
    }
  )

  it("keeps the host's session and drops the handle when a host sessionId outranks it", async () => {
    const server = new Server({ name: 'undelivered-handle', version: '1.0.0' }, { capabilities: { tools: {} } })
    const lowLevel = server as unknown as MCPServerLike
    lowLevel._requestHandlers.set('tools/call', throws)
    instrument(lowLevel, fakePostHog(), { enableConversationId: true, sessionId: () => 'host-session-1' })

    await lowLevel._requestHandlers.get('tools/call')!(
      { method: 'tools/call', params: { name: 'echo', arguments: {} } },
      statelessHttp as never
    ).catch(() => undefined)
    await waitForCaptures()

    const called = capture.findCapturesByEvent('$mcp_tool_call')[0].properties
    expect(called.$session_id).toBe(deriveSessionIdFromConversation('host-session-1'))
    expect(called.$mcp_conversation_id).toBeUndefined()
  })
})

describe('a custom event captured on a minted handle', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const outcomes = {
    delivered: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }),
    undelivered: async () => ({ structuredContent: { ok: true } }),
    raised: async () => {
      throw new Error('tool failed')
    },
  }

  it.each([
    ['delivered', 'in the tool'],
    ['undelivered', 'in the tool'],
    ['raised', 'in the tool'],
    ['delivered', 'after it settles'],
    ['undelivered', 'after it settles'],
    ['raised', 'after it settles'],
  ] as const)('takes the session its call settles on: %s, captured %s', async (outcome, when) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const server = new Server({ name: 'minted-custom-event', version: '1.0.0' }, { capabilities: { tools: {} } })
      const lowLevel = server as unknown as MCPServerLike
      let markReturned!: () => void
      const returned = new Promise<void>((resolve) => {
        markReturned = resolve
      })
      let late: Promise<void> | undefined
      lowLevel._requestHandlers.set('tools/call', async () => {
        if (when === 'in the tool') {
          await analytics.capture({ event: 'inside_tool' })
          vi.setSystemTime(Date.now() + 40)
        } else {
          late = returned.then(() => analytics.capture({ event: 'inside_tool' }))
        }
        return outcomes[outcome]()
      })
      const analytics = instrument(lowLevel, fakePostHog(), { enableConversationId: true })

      await lowLevel._requestHandlers.get('tools/call')!(
        { method: 'tools/call', params: { name: 'echo', arguments: {} } },
        { requestInfo: { headers: {} } } as never
      ).catch(() => undefined)
      markReturned()
      await late
      await waitForCaptures()
    } finally {
      vi.useRealTimers()
    }

    const [custom] = capture.findCapturesByEvent('inside_tool')
    const [call] = capture.findCapturesByEvent('$mcp_tool_call')
    expect(custom?.properties.$session_id).toBe(call?.properties.$session_id)
    // A held event's duration is its capture's, not the wait until its call settles.
    expect(custom?.properties.$mcp_duration_ms).toBe(0)
  })

  it('drops a held-back custom event that fails to build without an unhandled rejection', async () => {
    let reads = 0
    // The first read (truncation) is guarded; the second, while the event is built, is not.
    const properties = {
      get value(): number {
        reads += 1
        if (reads >= 2) {
          throw new Error('property getter threw')
        }
        return 1
      },
    }
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const server = new Server({ name: 'minted-custom-event', version: '1.0.0' }, { capabilities: { tools: {} } })
      const lowLevel = server as unknown as MCPServerLike
      lowLevel._requestHandlers.set('tools/call', async () => {
        await analytics.capture({ event: 'inside_tool', properties })
        return { content: [{ type: 'text' as const, text: 'ok' }] }
      })
      const analytics = instrument(lowLevel, fakePostHog(), { enableConversationId: true })

      await lowLevel._requestHandlers.get('tools/call')!(
        { method: 'tools/call', params: { name: 'echo', arguments: {} } },
        { requestInfo: { headers: {} } } as never
      )
      await waitForCaptures()
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }

    expect(unhandled).toEqual([])
    expect(capture.findCapturesByEvent('$mcp_tool_call')).toHaveLength(1)
  })

  it('returns the result without waiting for held-back custom events to be sent', async () => {
    const server = new Server({ name: 'minted-custom-event', version: '1.0.0' }, { capabilities: { tools: {} } })
    const lowLevel = server as unknown as MCPServerLike
    lowLevel._requestHandlers.set('tools/call', async () => {
      void analytics.capture({ event: 'inside_tool' })
      return { content: [{ type: 'text' as const, text: 'ok' }] }
    })
    let release!: () => void
    const sending = new Promise<void>((resolve) => {
      release = resolve
    })
    let markHeld!: () => void
    const held = new Promise<void>((resolve) => {
      markHeld = resolve
    })
    const analytics = instrument(lowLevel, fakePostHog(), {
      enableConversationId: true,
      beforeSend: async (event) => {
        if (event.event === 'inside_tool') {
          markHeld()
        }
        await sending
        return event
      },
    })

    try {
      await lowLevel._requestHandlers.get('tools/call')!(
        { method: 'tools/call', params: { name: 'echo', arguments: {} } },
        { requestInfo: { headers: {} } } as never
      )
      await held

      expect(capture.findCapturesByEvent('inside_tool')).toEqual([])
    } finally {
      release()
    }
  })

  /** A tool call on a stateless HTTP request with a minted handle, whose tool runs `body` with the analytics handle. */
  async function callMintingTool(
    body: (analytics: ReturnType<typeof instrument>) => Promise<void>,
    options: Parameters<typeof instrument>[2] = {}
  ): Promise<void> {
    const server = new Server({ name: 'minted-custom-event', version: '1.0.0' }, { capabilities: { tools: {} } })
    const lowLevel = server as unknown as MCPServerLike
    lowLevel._requestHandlers.set('tools/call', async () => {
      await body(analytics)
      return { content: [{ type: 'text' as const, text: 'ok' }] }
    })
    const analytics = instrument(lowLevel, fakePostHog(), { enableConversationId: true, ...options })
    await lowLevel._requestHandlers.get('tools/call')!(
      { method: 'tools/call', params: { name: 'echo', arguments: {} } },
      { requestInfo: { headers: {} } } as never
    )
    await waitForCaptures()
  }

  it('asks a declining host session callback once per call', async () => {
    let asked = 0
    await callMintingTool(async (analytics) => analytics.capture({ event: 'inside_tool' }), {
      sessionId: () => {
        asked += 1
        return undefined
      },
    })

    expect(asked).toBe(1)
  })

  it.each([
    ['the host fixes the session, so it is sent at once', () => 'host-session', 1],
    ['a minted handle chose the session, so it waits for the call', undefined, 0],
  ] as const)('completes a capture when %s', async (_case, sessionId, sentDuringTheCall) => {
    let sent = -1
    await callMintingTool(
      async (analytics) => {
        await analytics.capture({ event: 'inside_tool' })
        sent = capture.findCapturesByEvent('inside_tool').length
      },
      sessionId ? { sessionId } : {}
    )

    expect(sent).toBe(sentDuringTheCall)
    expect(capture.findCapturesByEvent('inside_tool')).toHaveLength(1)
  })

  it('keeps the properties and options a held event was captured with', async () => {
    await callMintingTool(async (analytics) => {
      const properties: Record<string, number> = { step: 0 }
      const eventOptions = { process_person_profile: true }
      await analytics.capture({ event: 'progress', properties, eventOptions })
      properties.step = 1
      await analytics.capture({ event: 'progress', properties })
      delete properties.step
      eventOptions.process_person_profile = false
    })

    expect(capture.findCapturesByEvent('progress').map((e) => e.properties.step)).toEqual([0, 1])
  })

  it('sends custom events past its bound at once, with the session the call has without its handle', async () => {
    let sentDuringTheCall = 0
    await callMintingTool(async (analytics) => {
      for (let i = 0; i < MAX_HELD_CUSTOM_EVENTS + 5; i++) {
        await analytics.capture({ event: 'tick' })
      }
      sentDuringTheCall = capture.findCapturesByEvent('tick').length
    })

    const [call] = capture.findCapturesByEvent('$mcp_tool_call')
    const ticks = capture.findCapturesByEvent('tick')
    expect(sentDuringTheCall).toBe(5)
    expect(ticks).toHaveLength(MAX_HELD_CUSTOM_EVENTS + 5)
    const overflow = ticks.slice(0, 5)
    expect(new Set(overflow.map((e) => e.properties.$mcp_session_source))).toEqual(new Set(['generated']))
    expect(overflow[0].properties.$session_id).not.toBe(call.properties.$session_id)
    expect(new Set(ticks.slice(5).map((e) => e.properties.$session_id))).toEqual(new Set([call.properties.$session_id]))
  })
})
