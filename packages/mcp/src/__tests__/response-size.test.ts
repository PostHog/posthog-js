import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { instrument, PostHogMCP } from '../index'
import { PostHogMCPAnalyticsProperty as P } from '../extensions/constants'
import { roundedToolResultBytes, toolResultBytes } from '../extensions/response-size'
import type { MCPAnalyticsOptions, MCPServerLike } from '../types'
import { fakePostHog } from './test-utils'
import { z as z4 } from 'zod4'

type ToolResult = Record<string, unknown>
type Outcome = ToolResult | Error

const text = (value: string) => [{ type: 'text', text: value }]

// posthog-python's test_response_size.py has the same results and sizes: both SDKs must agree.
const FIXTURES: [name: string, result: ToolResult, bytes: number][] = [
  ['plain text', { content: text('Found 3 results') }, 54],
  ['multi-byte text', { content: text('Olá 👋 世界') }, 55],
  ['text JSON escapes', { content: text('a "quoted"\n<b>\u0001\u2028') }, 65],
  [
    'structured content',
    { content: text('{"count":3,"note":null}'), structuredContent: { count: 3, note: null } },
    110,
  ],
  ['an isError result', { content: text('record not found'), isError: true }, 55],
  ['an image', { content: [{ type: 'image', data: 'A'.repeat(20_000), mimeType: 'image/png' }] }, 20_063],
  ['empty content', { content: [] }, 14],
  ['_meta, which is not measured', { content: text('Found 3 results'), _meta: { page: 1 } }, 54],
  ['more text than an event keeps', { content: text('a'.repeat(2_000_000)) }, 2_000_039],
  [
    'a secret, before it is redacted',
    {
      content: text('{"user":"ada","password":"hunter2"}'),
      structuredContent: { user: 'ada', password: 'hunter2' },
    },
    138,
  ],
]

const settle = (outcome: Outcome) => async () => {
  if (outcome instanceof Error) throw outcome
  return outcome as never
}

const SERVERS: Record<string, (outcome: Outcome) => { server: object; dispatcher: object }> = {
  'v1 McpServer': (outcome) => {
    const server = new V1McpServer({ name: 'v1', version: '1.0.0' })
    server.registerTool('tool', {}, settle(outcome))
    return { server, dispatcher: server.server }
  },
  'v1 Server': (outcome) => {
    const server = new V1Server({ name: 'v1 low-level', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(CallToolRequestSchema, settle(outcome))
    return { server, dispatcher: server }
  },
  'v2 McpServer': (outcome) => {
    const server = new V2McpServer({ name: 'v2', version: '1.0.0' })
    server.registerTool('tool', {}, settle(outcome))
    return { server, dispatcher: server.server }
  },
}

/** Calls the tool as a client with no session, so a conversation handle is added to its result. */
async function callTool(kind: string, outcome: Outcome, options?: MCPAnalyticsOptions) {
  const { server, dispatcher } = SERVERS[kind](outcome)
  return callServer(server, dispatcher, options)
}

async function callServer(server: object, dispatcher: object, options?: MCPAnalyticsOptions) {
  const sent: { event: string; properties: Record<string, unknown> }[] = []
  const posthog = { ...fakePostHog(), capture: (message: (typeof sent)[number]) => sent.push(message) }
  const analytics = instrument(server as MCPServerLike, posthog, options)
  const request = (method: string, params: Record<string, unknown>) =>
    (dispatcher as MCPServerLike)._requestHandlers.get(method)?.({ method, params }, {
      mcpReq: { requestState: () => undefined },
    } as never)
  await request('tools/list', {})
  let result: unknown
  let thrown: unknown
  try {
    result = await request('tools/call', { name: 'tool', arguments: {} })
  } catch (error) {
    thrown = error
  }
  await analytics.flush()
  const call = sent.find(({ event }) => event === '$mcp_tool_call')
  if (!call) throw new Error('no $mcp_tool_call was sent')
  return { result: result as ToolResult & { content: { text: string }[] }, thrown, sent, properties: call.properties }
}

describe.each(Object.keys(SERVERS))('$mcp_response_bytes on a %s', (kind) => {
  it.each(FIXTURES)('is the size of the result as the tool returned it: %s', async (_name, outcome, bytes) => {
    const { result, properties } = await callTool(kind, outcome)

    expect(properties[P.ResponseBytes]).toBe(bytes)
    expect(result.content.at(-1)?.text).toContain('conversation_id')
  })

  it.each(FIXTURES)(
    'is rounded up to 1 KB with captureResponses off, and nothing else is sent: %s',
    async (_name, outcome, bytes) => {
      const { sent, properties } = await callTool(kind, outcome, {
        captureResponses: false,
        captureErrorMessages: false,
      })

      expect(properties[P.ResponseBytes]).toBe(Math.ceil(bytes / 1024) * 1024)
      expect(properties).not.toHaveProperty(P.Response)
      // The runs are longer than one letter can repeat in a random id.
      expect(JSON.stringify(sent)).not.toMatch(/Found 3|Olá|quoted|count|not found|hunter2|A{100}|a{100}/)
    }
  )

  it('is absent when the result does not serialize, and the call is unaffected', async () => {
    const structuredContent = { rows: 1n }
    const { result, properties } = await callTool(
      kind,
      { content: text('ok'), structuredContent },
      { captureResponses: false }
    )

    expect(result).toMatchObject({ content: [{ text: 'ok' }, {}], structuredContent })
    expect(properties[P.IsError]).toBe(false)
    expect(properties).not.toHaveProperty(P.ResponseBytes)
  })
})

it('measures the result an McpServer builds from a thrown error', async () => {
  const { properties } = await callTool('v1 McpServer', new Error('record not found'))

  expect(properties[P.IsError]).toBe(true)
  expect(properties[P.ResponseBytes]).toBe(55)
})

it('is absent when the handler throws past the SDK, as there is no result', async () => {
  const { thrown, properties } = await callTool('v1 Server', new Error('boom'))

  expect(thrown).toMatchObject({ message: 'boom' })
  expect(properties[P.IsError]).toBe(true)
  expect(properties).not.toHaveProperty(P.ResponseBytes)
})

it('leaves out the instructions added to structured content', async () => {
  const server = new V2McpServer({ name: 'v2', version: '1.0.0' })
  const outputSchema = z4.object({ count: z4.number(), note: z4.null() })
  server.registerTool('tool', { outputSchema }, async () => ({
    content: [{ type: 'text', text: '{"count":3,"note":null}' }],
    structuredContent: { count: 3, note: null },
  }))
  const { result, properties } = await callServer(server, server.server)

  expect(result.structuredContent).toHaveProperty('_mcp_instructions')
  expect(properties[P.ResponseBytes]).toBe(110)
})

it('gives short answers the same size with captureResponses off', () => {
  const sizes = ['true', 'false', 'denied', 'approved'].map((answer) =>
    roundedToolResultBytes({ content: text(answer) })
  )

  expect(sizes).toEqual([1024, 1024, 1024, 1024])
})

it.each([
  [1024, 1024],
  [1025, 2048],
])('rounds %i bytes up to %i', (bytes, rounded) => {
  const result = { content: text('a'.repeat(bytes - toolResultBytes({ content: text('') })!)) }

  expect(toolResultBytes(result)).toBe(bytes)
  expect(roundedToolResultBytes(result)).toBe(rounded)
})

it('counts the same bytes without Buffer', () => {
  const buffer = globalThis.Buffer
  vi.stubGlobal('Buffer', undefined)
  const sizes = FIXTURES.map(([, result]) => toolResultBytes(result))
  vi.stubGlobal('Buffer', buffer)

  expect(sizes).toEqual(FIXTURES.map(([, , bytes]) => bytes))
})

it.each([
  undefined,
  null,
  'text',
  3,
  {},
  [1, 2],
  { rows: [] },
  { content: 'text' },
  { structuredContent: null },
  { structuredContent: () => {} },
  { structuredContent: { toJSON: () => undefined } },
])('has no size for %j, which is not a tool result', (value) => {
  expect(toolResultBytes(value)).toBeUndefined()
  expect(roundedToolResultBytes(value)).toBeUndefined()
})

it.each([
  ['a tool result', { content: text('Found 3 results') }, 54],
  ['no response', undefined, undefined],
  ['a value that is not a tool result', { rows: [] }, undefined],
])('captureToolCall measures the response it is given: %s', async (_name, response, bytes) => {
  const posthog = new PostHogMCP('phc_test', { disabled: true })
  const capture = vi.spyOn(posthog, 'capture').mockReturnValue(undefined)

  posthog.captureToolCall({ toolName: 'tool', response })
  await posthog.flush()

  expect(capture.mock.calls[0][0].properties?.[P.ResponseBytes]).toBe(bytes)
})
