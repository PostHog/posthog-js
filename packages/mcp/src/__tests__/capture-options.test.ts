import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'
import { instrument } from '../index'
import { PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from '../extensions/constants'
import { McpEventSink } from '../extensions/sink'
import type { MCPAnalyticsOptions, McpEvent, MCPServerLike } from '../types'
import { fakePostHog } from './test-utils'

const P = PostHogMCPAnalyticsProperty
const TOOL = 'Get_Organization_Memberships'
const SECRET_ARGUMENT = 'argument-secret'
const SECRET_RESULT = 'result-secret'
const SECRET_ERROR = 'error-secret'

type Behaviour = 'returns' | 'throws' | 'isError'

/** A real server, instrumented before it connects so `initialize` is seen too. */
async function run(analytics: MCPAnalyticsOptions, behaviour: Behaviour = 'returns') {
  const server = new McpServer({ name: 'memberships', version: '1.0.0' })
  server.registerTool(TOOL, { inputSchema: { query: z.string() } }, async () => {
    if (behaviour === 'throws') {
      throw new TypeError(SECRET_ERROR)
    }
    return {
      content: [{ type: 'text' as const, text: behaviour === 'isError' ? SECRET_ERROR : SECRET_RESULT }],
      isError: behaviour === 'isError',
    }
  })
  const posthog = fakePostHog()
  const sent: Array<{ event: string; properties: Record<string, any> }> = []
  posthog.capture = (message: any) => sent.push(message)
  const events: McpEvent[] = []
  const original = McpEventSink.prototype.capture
  McpEventSink.prototype.capture = function (this: McpEventSink, event, options) {
    events.push(event)
    return original.call(this, event, options)
  }

  const handle = instrument(server as unknown as MCPServerLike, posthog, analytics)
  const client = new Client({ name: 'client', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([client.connect(clientTransport), server.server.connect(serverTransport)])
  await client.listTools()
  await client.request(
    { method: 'tools/call', params: { name: TOOL, arguments: { query: SECRET_ARGUMENT } } },
    CallToolResultSchema
  )
  await handle.flush()
  McpEventSink.prototype.capture = original
  await clientTransport.close()
  return {
    events,
    sent,
    named: (name: string) => sent.filter((message) => message.event === name).map(({ properties }) => properties),
  }
}

describe('payload capture options', () => {
  it('captures every payload by default', async () => {
    const { named } = await run({})

    expect(named(PostHogMCPAnalyticsEvent.Initialize)[0]).toHaveProperty(P.Parameters)
    expect(named(PostHogMCPAnalyticsEvent.ToolsList)[0]).toHaveProperty(P.Parameters)
    expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toMatchObject({
      [P.Parameters]: { request: { params: { arguments: { query: SECRET_ARGUMENT } } } },
      [P.Response]: { content: expect.arrayContaining([expect.objectContaining({ text: SECRET_RESULT })]) },
    })
  })

  describe('captureParameters: false', () => {
    it('sends no $mcp_parameters on any event, and never builds them', async () => {
      const { events, sent, named } = await run({ captureParameters: false })

      expect(events.length).toBeGreaterThanOrEqual(3)
      for (const event of events) {
        expect(event.parameters).toBeUndefined()
      }
      for (const message of sent) {
        expect(message.properties).not.toHaveProperty(P.Parameters)
      }
      expect(JSON.stringify(sent)).not.toContain(SECRET_ARGUMENT)
      expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toMatchObject({
        [P.ToolName]: TOOL,
        [P.InputKeys]: ['query'],
        [P.Response]: { content: expect.arrayContaining([expect.objectContaining({ text: SECRET_RESULT })]) },
      })
    })
  })

  describe('captureResponses: false', () => {
    it.each<Behaviour>(['returns', 'isError'])(
      'sends no $mcp_response on a call that %s, and never builds it',
      async (behaviour) => {
        const { events, sent, named } = await run({ captureResponses: false }, behaviour)

        expect(events.find((event) => event.resourceName === TOOL)?.response).toBeUndefined()
        expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).not.toHaveProperty(P.Response)
        expect(JSON.stringify(sent)).not.toContain(SECRET_RESULT)
        expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toHaveProperty(P.Parameters)
      }
    )
  })

  describe('captureErrorMessages: false', () => {
    it.each<{ behaviour: Behaviour; type: string }>([
      { behaviour: 'throws', type: 'TypeError' },
      { behaviour: 'isError', type: 'Error' },
    ])(
      'replaces the message of a call that $behaviour with a placeholder, and keeps the failure',
      async ({ behaviour, type }) => {
        const { events, named } = await run({ captureErrorMessages: false }, behaviour)

        const placeholder = `Tool ${TOOL} returned an error`
        const [call] = named(PostHogMCPAnalyticsEvent.ToolCall)
        const [exception] = named(PostHogMCPAnalyticsEvent.Exception)
        expect(call).toMatchObject({ [P.IsError]: true, [P.ErrorMessage]: placeholder, [P.ErrorType]: type })
        expect((exception.$exception_list as Array<{ value: string; type: string }>).map(({ value }) => value)).toEqual(
          [placeholder]
        )
        expect(exception.$exception_list[0].type).toBe(type)
        // An `isError` result's content is the response, which `captureResponses` governs.
        expect(events.find((event) => event.resourceName === TOOL)?.error?.$exception_list?.[0].value).toBe(
          behaviour === 'throws' ? SECRET_ERROR : ''
        )
      }
    )

    it('keeps the message by default', async () => {
      const { named } = await run({}, 'throws')

      expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0][P.ErrorMessage]).toBe(SECRET_ERROR)
    })
  })

  it('with all three off, no event carries what the call took or returned', async () => {
    const { sent } = await run(
      { captureParameters: false, captureResponses: false, captureErrorMessages: false },
      'throws'
    )

    for (const secret of [SECRET_ARGUMENT, SECRET_RESULT, SECRET_ERROR]) {
      expect(JSON.stringify(sent)).not.toContain(secret)
    }
  })
})
