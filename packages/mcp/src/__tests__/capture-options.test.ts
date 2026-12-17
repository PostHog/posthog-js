import { CallToolResultSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { instrument } from '../index'
import { PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from '../extensions/constants'
import * as payloads from '../extensions/mcp-payloads'
import { McpEventSink } from '../extensions/sink'
import type { MCPAnalyticsOptions, McpEvent, MCPServerLike } from '../types'
import { fakePostHog } from './test-utils'

const P = PostHogMCPAnalyticsProperty
const TOOL = 'Get_Organization_Memberships'
const SECRET_ARGUMENT = 'argument-secret'
const SECRET_RESULT = 'result-secret'
const SECRET_ERROR = 'error-secret'

type Behaviour = 'returns' | 'throws' | 'isError'

/** An error whose message names the function and file it is thrown from. */
function lookupMembership(): TypeError {
  return new TypeError(`${SECRET_ERROR}: lookupMembership failed in ${fileURLToPath(import.meta.url)}`)
}

/** An error whose `stacktrace` differs from its `stack`, as some runtimes and libraries set it. */
function withStacktrace(error: Error): Error {
  return Object.assign(error, { stacktrace: `${error.stack}\n    at handler (/srv/app.js:2:2)` })
}

/** A real server, instrumented before it connects so `initialize` is seen too. */
async function run(
  analytics: MCPAnalyticsOptions,
  behaviour: Behaviour = 'returns',
  thrown: unknown = new TypeError(SECRET_ERROR),
  listEnvelope: Record<string, unknown> = {},
  resultErrorText = SECRET_ERROR
) {
  const server = new McpServer({ name: 'memberships', version: '1.0.0' })
  server.registerTool(TOOL, { inputSchema: { query: z.string() } }, async () => {
    if (behaviour === 'throws') {
      throw thrown
    }
    return {
      content: [{ type: 'text' as const, text: behaviour === 'isError' ? resultErrorText : SECRET_RESULT }],
      isError: behaviour === 'isError',
    }
  })
  const listTools = (server.server as any)._requestHandlers.get('tools/list')
  server.server.setRequestHandler(ListToolsRequestSchema, async (request, extra) => ({
    ...(await listTools(request, extra)),
    ...listEnvelope,
  }))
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
    expect(named(PostHogMCPAnalyticsEvent.Initialize)[0]).toHaveProperty(P.Response)
    expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toMatchObject({
      [P.Parameters]: { request: { params: { arguments: { query: SECRET_ARGUMENT } } } },
      [P.Response]: { content: expect.arrayContaining([expect.objectContaining({ text: SECRET_RESULT })]) },
    })
  })

  describe('captureParameters: false', () => {
    it('sends no $mcp_parameters on any event, and never builds them', async () => {
      const build = vi.spyOn(payloads, 'buildCapturedMcpParameters')
      const { events, sent, named } = await run({ captureParameters: false })

      expect(build).not.toHaveBeenCalled()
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
      'sends no $mcp_response on any event for a call that %s, and never builds it',
      async (behaviour) => {
        const { events, sent, named } = await run({ captureResponses: false }, behaviour)

        expect(events.find((event) => event.resourceName === TOOL)?.response).toBeUndefined()
        for (const message of sent) {
          expect(message.properties).not.toHaveProperty(P.Response)
        }
        expect(JSON.stringify(sent)).not.toContain(SECRET_RESULT)
        expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toHaveProperty(P.Parameters)
      }
    )
  })

  it.each<{ name: string; envelope: Record<string, unknown>; response: unknown }>([
    { name: 'keeps the envelope', envelope: { nextCursor: 'page-2' }, response: { nextCursor: 'page-2' } },
    { name: 'omits an envelope with no values', envelope: { nextCursor: undefined }, response: undefined },
  ])('$name of a tools/list when captureResponses is false', async ({ envelope, response }) => {
    const { named } = await run({ captureResponses: false }, 'returns', undefined, envelope)

    expect(named(PostHogMCPAnalyticsEvent.ToolsList)[0][P.Response]).toEqual(response)
  })

  describe('captureErrorMessages: false', () => {
    it.each<{ name: string; behaviour: Behaviour; thrown?: unknown; types: string[]; thrownFrom?: string }>([
      { name: 'throws an Error', behaviour: 'throws', types: ['TypeError'] },
      {
        name: 'throws an Error with a cause',
        behaviour: 'throws',
        thrown: new TypeError(SECRET_ERROR, { cause: new RangeError(SECRET_ERROR) }),
        types: ['TypeError', 'RangeError'],
      },
      {
        name: 'throws an object that names its type',
        behaviour: 'throws',
        thrown: { name: 'RateLimitError', message: SECRET_ERROR },
        types: ['RateLimitError'],
      },
      {
        name: 'throws an Error whose message reads like a stack frame',
        behaviour: 'throws',
        thrown: new TypeError(`lookup failed\n    at ${SECRET_ERROR} (/srv/${SECRET_ERROR}.js:1:1)`),
        types: ['TypeError'],
      },
      {
        name: 'throws an Error with a stacktrace that differs from its stack',
        behaviour: 'throws',
        thrown: withStacktrace(new TypeError(`lookup failed\n    at ${SECRET_ERROR} (/srv/${SECRET_ERROR}.js:1:1)`)),
        types: ['TypeError'],
      },
      {
        name: 'throws an Error whose message names where it was thrown',
        behaviour: 'throws',
        thrown: lookupMembership(),
        types: ['TypeError'],
        thrownFrom: 'lookupMembership',
      },
      {
        name: 'throws an object wrapping an Error whose message reads like a stack frame',
        behaviour: 'throws',
        thrown: {
          error: new RangeError(`lookup failed\n    at ${SECRET_ERROR} (/srv/${SECRET_ERROR}.js:1:1)`),
        },
        types: ['RangeError'],
      },
      {
        name: 'throws an AggregateError',
        behaviour: 'throws',
        thrown: new AggregateError(
          [new RangeError(`member\n    at ${SECRET_ERROR} (/srv/${SECRET_ERROR}.js:1:1)`)],
          SECRET_ERROR
        ),
        types: ['AggregateError', 'RangeError'],
      },
      {
        name: 'throws a value that cannot be read',
        behaviour: 'throws',
        thrown: {
          isError: true,
          get content(): never {
            throw new Error(SECRET_ERROR)
          },
        },
        types: ['Error'],
      },
      { name: 'returns isError', behaviour: 'isError', types: ['Error'] },
    ])(
      'replaces every message of a call that $name with a placeholder, and keeps the failure',
      async ({ behaviour, thrown, types, thrownFrom }) => {
        const { events, sent, named } = await run(
          { captureErrorMessages: false, captureResponses: false },
          behaviour,
          thrown
        )

        const placeholder = `Tool ${TOOL} returned an error`
        const [call] = named(PostHogMCPAnalyticsEvent.ToolCall)
        const [exception] = named(PostHogMCPAnalyticsEvent.Exception)
        expect(call).toMatchObject({
          [P.IsError]: true,
          [P.ErrorMessage]: placeholder,
          [P.ErrorType]: types[0],
        })
        expect(exception.$exception_list).toMatchObject(types.map((type) => ({ type, value: placeholder })))
        expect(exception.$exception_list).toHaveLength(types.length)
        for (const entry of exception.$exception_list.filter(({ type }: { type: string }) =>
          ['TypeError', 'RangeError', 'AggregateError'].includes(type)
        )) {
          expect(entry.stacktrace.frames.length).toBeGreaterThan(0)
        }
        if (thrownFrom) {
          expect(exception.$exception_list[0].stacktrace.frames).toContainEqual(
            expect.objectContaining({ function: thrownFrom })
          )
        }
        expect(JSON.stringify(sent)).not.toContain(SECRET_ERROR)
        if (behaviour === 'isError') {
          // An `isError` result's content is the response, which is never read for the error.
          expect(events.find((event) => event.resourceName === TOOL)?.error?.$exception_list?.[0].value).toBe('')
        }
      }
    )

    it('sends no stack that opens with a message the error no longer has', async () => {
      const thrown = new TypeError(`lookup failed\n    at ${SECRET_ERROR} (/srv/${SECRET_ERROR}.js:1:1)`)
      void thrown.stack
      thrown.message = `membership ${thrown.message}`
      const { sent, named } = await run({ captureErrorMessages: false, captureResponses: false }, 'throws', thrown)

      expect(named(PostHogMCPAnalyticsEvent.Exception)[0].$exception_list).toMatchObject([{ type: 'TypeError' }])
      expect(JSON.stringify(sent)).not.toContain(SECRET_ERROR)
    })

    it('keeps returned error types consistent with and without message capture', async () => {
      const text = `TypeError: ${SECRET_ERROR}`
      const captured = await run({ captureResponses: false }, 'isError', undefined, {}, text)
      const withheld = await run(
        { captureResponses: false, captureErrorMessages: false },
        'isError',
        undefined,
        {},
        text
      )
      for (const [runResult, message] of [
        [captured, text],
        [withheld, `Tool ${TOOL} returned an error`],
      ] as const) {
        expect(runResult.named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toMatchObject({
          [P.IsError]: true,
          [P.ErrorType]: 'Error',
          [P.ErrorMessage]: message,
        })
        expect(runResult.named(PostHogMCPAnalyticsEvent.Exception)[0].$exception_list).toMatchObject([
          { type: 'Error', value: message, mechanism: { synthetic: true } },
        ])
      }
      expect(JSON.stringify(withheld.sent)).not.toContain(SECRET_ERROR)
    })

    it('keeps the message by default', async () => {
      const { named } = await run({}, 'throws')

      expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0][P.ErrorMessage]).toBe(SECRET_ERROR)
    })
  })

  it('still sends a failure too large to keep its exception list', async () => {
    const { named } = await run(
      {
        captureErrorMessages: false,
        eventProperties: () =>
          Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`field_${i}`, 'x'.repeat(30_000)])),
      },
      'throws'
    )

    expect(named(PostHogMCPAnalyticsEvent.ToolCall)[0]).toMatchObject({ [P.IsError]: true, [P.ToolName]: TOOL })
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
