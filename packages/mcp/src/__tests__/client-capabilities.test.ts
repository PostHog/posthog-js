import {
  createMcpHandler,
  InMemoryTransport as V2InMemoryTransport,
  McpServer as V2McpServer,
  Server as V2Server,
} from '@modelcontextprotocol/server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListResourcesResultSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

import { instrument, PostHogMCP } from '../index'
import { clientCapabilityTokens, readClientCapabilities } from '../extensions/client-capabilities'
import { PostHogMCPAnalyticsProperty } from '../extensions/constants'
import { MCPAnalyticsEventType } from '../extensions/event-types'
import { processMcpEvent } from '../extensions/sink'
import type { MCPAnalyticsOptions, MCPServerLike, McpEvent } from '../types'
import { EventCapture, fakePostHog } from './test-utils'

const KEY = 'io.modelcontextprotocol/clientCapabilities'
const PROPERTY = PostHogMCPAnalyticsProperty.ClientCapabilities
const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'

// --- the token rule ---------------------------------------------------------
// The same cases as posthog-python's test_client_capabilities.py, so both SDKs
// send the same array for the same request.

describe('the token rule', () => {
  it.each([
    [
      'the spec example',
      {
        sampling: { tools: {} },
        elicitation: { form: {}, url: {} },
        extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['x'] } },
        roots: { listChanged: true },
      },
      [
        'elicitation',
        'elicitation.form',
        'elicitation.url',
        'extensions',
        'extensions.io.modelcontextprotocol/ui',
        'roots',
        'sampling',
        'sampling.tools',
      ],
    ],
    ['a bare elicitation, which is form mode', { elicitation: {} }, ['elicitation', 'elicitation.form']],
    ['a URL-only elicitation', { elicitation: { url: {} } }, ['elicitation', 'elicitation.url']],
    ['a setting inside elicitation, which is not form mode', { elicitation: { form: true } }, ['elicitation']],
    ['an empty object', {}, []],
    ['a capability the SDK does not know', { futureThing: { mode: {} } }, ['futureThing', 'futureThing.mode']],
    ['values that are not objects', { a: true, b: 1, c: 'x', d: [{}], e: null, f: { g: [], h: null } }, ['f']],
    ['nothing deeper than one level', { a: { b: { c: { d: {} } } } }, ['a', 'a.b']],
    ['empty keys', { '': {}, a: { '': {} } }, ['a']],
    ['a non-empty elicitation', { elicitation: { x: 1 } }, ['elicitation']],
    ['an elicitation below the top level', { nested: { elicitation: {} } }, ['nested', 'nested.elicitation']],
  ])('%s', (_name, capabilities, tokens) => {
    expect(clientCapabilityTokens(capabilities)).toEqual(tokens)
  })

  it.each([null, [], 'sampling', 1, true, undefined])('gives no tokens for %j, which is not an object', (value) => {
    expect(clientCapabilityTokens(value)).toBeUndefined()
  })

  it('leaves long tokens out, then sorts by code point and keeps the first 32', () => {
    const capabilities: Record<string, unknown> = {}
    for (let i = 0; i < 40; i++) capabilities[`k${String(i).padStart(2, '0')}`] = {}
    capabilities['a'.repeat(128)] = { b: {} } // "a…a.b" is 130 code points
    capabilities['é'.repeat(128)] = {} // 128 code points, 256 bytes: kept
    capabilities.Z = {} // sorts before lower case by code point

    const tokens = clientCapabilityTokens(capabilities) as string[]

    expect(tokens).toHaveLength(32)
    expect(tokens.slice(0, 2)).toEqual(['Z', 'a'.repeat(128)])
    expect(tokens).not.toContain('a'.repeat(128) + '.b')
    expect(tokens.at(-1)).toBe('k29')
    expect(clientCapabilityTokens({ ['é'.repeat(128)]: {} })).toEqual(['é'.repeat(128)])
  })

  it('counts and orders astral characters by code point, not UTF-16 code unit', () => {
    // U+1F600 is two UTF-16 code units that sort before U+FF5E in JavaScript's own order.
    const astral = '😀'
    const capabilities = { [astral.repeat(128)]: {}, [astral.repeat(129)]: {}, '～': {}, [astral]: { '～': {} } }

    expect(clientCapabilityTokens(capabilities)).toEqual(['～', astral, `${astral}.～`, astral.repeat(128)])
  })

  it('counts a key with astral characters in code points when it measures its child tokens', () => {
    // "😀." and 126 letters is 128 code points, 129 UTF-16 code units.
    expect(clientCapabilityTokens({ '😀': { ['a'.repeat(126)]: {}, ['a'.repeat(127)]: {} } })).toEqual([
      '😀',
      `😀.${'a'.repeat(126)}`,
    ])
  })

  it('reads keys that name object properties as plain keys', () => {
    const capabilities = JSON.parse('{"__proto__": {"x": {}}, "constructor": {}, "toString": {"valueOf": {}}}')

    expect(clientCapabilityTokens(capabilities)).toEqual([
      '__proto__',
      '__proto__.x',
      'constructor',
      'toString',
      'toString.valueOf',
    ])
    expect(({} as Record<string, unknown>).x).toBeUndefined()
  })

  it('keeps the same 32 tokens as sorting every token would', () => {
    // A seeded generator, so a failure names an input that can be replayed.
    let seed = 42
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed % n
    }
    const alphabet = ['a', 'b', 'Z', '.', 'é', '～', '😀', '\ud800', '']
    const name = (): string => Array.from({ length: 1 + next(4) }, () => alphabet[next(alphabet.length)]).join('')
    const codePoints = (token: string): number[] => Array.from(token, (char) => char.codePointAt(0) as number)
    const byCodePoint = (left: string, right: string): number => {
      const [a, b] = [codePoints(left), codePoints(right)]
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        if (a[i] !== b[i]) return a[i] - b[i]
      }
      return a.length - b.length
    }

    for (let run = 0; run < 200; run++) {
      const capabilities: Record<string, Record<string, unknown>> = {}
      for (let i = next(60); i > 0; i--) {
        const children: Record<string, unknown> = {}
        for (let j = next(6); j > 0; j--) children[name()] = next(3) === 0 ? true : {}
        capabilities[name()] = children
      }
      const every = new Set<string>()
      for (const [key, children] of Object.entries(capabilities)) {
        if (key === '') continue
        if (key === 'elicitation' && Object.keys(children).length === 0) every.add('elicitation.form')
        every.add(key)
        for (const [child, value] of Object.entries(children)) {
          if (child !== '' && typeof value === 'object') every.add(`${key}.${child}`)
        }
      }
      const expected = [...every].sort(byCodePoint).slice(0, 32)

      expect(clientCapabilityTokens(capabilities)).toEqual(expected)
    }
  })

  it('reads a long key with many children without building a token for each', () => {
    const children = Object.fromEntries(Array.from({ length: 4096 }, (_, i) => [`c${i}`, {}]))

    expect(clientCapabilityTokens({ ['k'.repeat(16384)]: children, roots: {} })).toEqual(['roots'])
  })
})

// --- where it is read -------------------------------------------------------

describe('reading the current request', () => {
  const request = (meta?: Record<string, unknown>) => ({
    method: 'tools/call',
    params: { name: 'search_docs', _meta: meta },
  })
  const ctx = (envelope: Record<string, unknown>) => ({ mcpReq: { envelope } }) as never

  it('prefers the envelope MCP SDK v2 moved the key to', () => {
    expect(readClientCapabilities(request({ [KEY]: { roots: {} } }), ctx({ [KEY]: { sampling: {} } }))).toEqual([
      'sampling',
    ])
  })

  it('reads _meta when the envelope does not hold the key', () => {
    const envelope = ctx({ 'io.modelcontextprotocol/protocolVersion': MODERN })
    expect(readClientCapabilities(request({ [KEY]: { roots: {} } }), envelope)).toEqual(['roots'])
  })

  it('gives nothing for an envelope value that is not an object, without falling back to _meta', () => {
    expect(readClientCapabilities(request({ [KEY]: { roots: {} } }), ctx({ [KEY]: null }))).toBeUndefined()
  })
})

// --- the event builder ------------------------------------------------------

async function payloads(event: McpEvent): Promise<Record<string, Record<string, unknown>>> {
  const processed = await processMcpEvent(
    { eventType: MCPAnalyticsEventType.mcpToolsCall, sessionId: 'ses_1', resourceName: 'explode', ...event },
    { enableExceptionAutocapture: true }
  )
  return Object.fromEntries((processed?.captures ?? []).map((capture) => [capture.event, capture.properties]))
}

const FAILED: McpEvent = { isError: true, error: { $exception_list: [{ type: 'Error', value: 'boom' }] } }

describe('the event builder', () => {
  it('keeps the property off the exception, which still carries the custom properties', async () => {
    const sent = await payloads({ ...FAILED, clientCapabilities: ['sampling'], properties: { plan: 'pro' } })

    expect(sent.$mcp_tool_call[PROPERTY]).toEqual(['sampling'])
    expect(sent.$exception).not.toHaveProperty(PROPERTY)
    expect(sent.$exception.plan).toBe('pro')
  })

  it('sends an empty array, and nothing when the request declared none this way', async () => {
    expect((await payloads({ clientCapabilities: [] })).$mcp_tool_call[PROPERTY]).toEqual([])
    expect((await payloads({})).$mcp_tool_call).not.toHaveProperty(PROPERTY)
  })

  it('does not let host properties set it', async () => {
    const forged = await payloads({ ...FAILED, properties: { [PROPERTY]: ['forged'] } })
    expect(forged.$mcp_tool_call).not.toHaveProperty(PROPERTY)
    expect(forged.$exception).not.toHaveProperty(PROPERTY)

    const real = await payloads({ clientCapabilities: ['roots'], properties: { [PROPERTY]: ['forged'] } })
    expect(real.$mcp_tool_call[PROPERTY]).toEqual(['roots'])
  })

  it('keeps the property whole under the size bound, or drops it whole', async () => {
    const tokens = Array.from({ length: 32 }, (_, i) => `${String(i).padStart(2, '0')}${'x'.repeat(126)}`)
    const big = (size: number): McpEvent => ({
      clientCapabilities: tokens,
      userIntent: 'i',
      parameters: 'p'.repeat(size),
    })

    // A large payload is shrunk first, and the tokens are kept as they were.
    expect((await payloads(big(200_000))).$mcp_tool_call[PROPERTY]).toEqual(tokens)

    // Something that cannot shrink leaves no room for them: they go whole.
    const crowded: McpEvent = { clientCapabilities: tokens, serverBuild: 'b'.repeat(100_000) }
    expect((await payloads(crowded)).$mcp_tool_call).not.toHaveProperty(PROPERTY)

    // Where dropping them would not make the event fit either, they are kept.
    const unfit: McpEvent = { clientCapabilities: tokens, serverBuild: 'b'.repeat(110_000) }
    expect((await payloads(unfit)).$mcp_tool_call[PROPERTY]).toEqual(tokens)
  })
})

// --- on the wire ------------------------------------------------------------

type Meta = Record<string, unknown>

const searchDocs = async () => ({ content: [{ type: 'text' as const, text: 'found' }] })
const explode = async (): Promise<never> => {
  throw new Error('boom')
}

function v2HighLevel(options?: MCPAnalyticsOptions): () => V2McpServer {
  return () => {
    const server = new V2McpServer({ name: 'docs', version: '1.0.0' })
    server.registerTool('search_docs', { description: 'Search the docs' }, searchDocs)
    server.registerTool('explode', { description: 'Always fails' }, explode)
    instrument(server as unknown as MCPServerLike, fakePostHog(), options)
    return server
  }
}

function v2LowLevel(options?: MCPAnalyticsOptions): () => V2Server {
  return () => {
    const server = new V2Server({ name: 'docs', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler('tools/list', async () => ({
      tools: [{ name: 'search_docs', inputSchema: { type: 'object' as const } }],
    }))
    server.setRequestHandler('tools/call', async (request) => {
      if (request.params.name === 'explode') {
        return await explode()
      }
      return await searchDocs()
    })
    instrument(server as unknown as MCPServerLike, fakePostHog(), options)
    return server
  }
}

/** One raw JSON-RPC request over streamable HTTP, on a fresh server, as a stateless v2 host serves it. */
async function post(
  build: () => V2McpServer | V2Server,
  method: string,
  params: Record<string, unknown>,
  capabilities: unknown | undefined
): Promise<void> {
  const handler = createMcpHandler(build, { responseMode: 'json' })
  const modern = capabilities !== undefined
  const meta: Meta | undefined = modern
    ? {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1.0.0' },
        [KEY]: capabilities,
      }
    : undefined
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': modern ? MODERN : LEGACY,
        ...(modern ? { 'mcp-method': method } : {}),
        ...(modern && typeof params.name === 'string' ? { 'mcp-name': params.name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: { ...params, ...(meta && { _meta: meta }) },
      }),
    })
  )
  expect(response.status).toBe(200)
}

describe('MCP SDK v2 over streamable HTTP', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const sent = (name: string) => capture.getCaptures().filter((event) => event.event === name)

  it.each([
    ['McpServer', v2HighLevel],
    ['Server', v2LowLevel],
  ])('%s records what a 2026-07-28 tool call declares, read off the request envelope', async (_name, build) => {
    await post(
      build(),
      'tools/call',
      { name: 'search_docs', arguments: {} },
      { sampling: { tools: {} }, elicitation: {} }
    )
    await post(build(), 'tools/list', {}, {})

    expect(sent('$mcp_tool_call')[0].properties[PROPERTY]).toEqual([
      'elicitation',
      'elicitation.form',
      'sampling',
      'sampling.tools',
    ])
    expect(sent('$mcp_tools_list')[0].properties[PROPERTY]).toEqual([])
  })

  it('keeps two concurrent requests on one server instance apart', async () => {
    const server = v2HighLevel()()
    const [client, transport] = V2InMemoryTransport.createLinkedPair()
    await server.connect(transport)
    const replies = new Map<unknown, () => void>()
    client.onmessage = (message) => replies.get((message as { id?: unknown }).id)?.()
    await client.start()
    const call = (id: number, meta?: Meta) =>
      new Promise<void>((resolve) => {
        replies.set(id, resolve)
        void client.send({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name: 'search_docs', arguments: { n: id }, ...(meta && { _meta: meta }) },
        })
      })

    await Promise.all([
      call(1, {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1.0.0' },
        [KEY]: { sampling: {} },
      }),
      call(2),
    ])
    await client.close()

    const byArgument = (n: number) =>
      sent('$mcp_tool_call').find((event) => JSON.stringify(event.properties.$mcp_parameters).includes(`"n":${n}`))
    expect(sent('$mcp_tool_call')).toHaveLength(2)
    expect(byArgument(1)?.properties[PROPERTY]).toEqual(['sampling'])
    expect(byArgument(2)?.properties).not.toHaveProperty(PROPERTY)
  })

  it('records it with parameter capture off', async () => {
    await post(
      v2HighLevel({ captureParameters: false }),
      'tools/call',
      { name: 'search_docs', arguments: {} },
      { elicitation: { form: {} } }
    )

    const call = sent('$mcp_tool_call')[0].properties
    expect(call[PROPERTY]).toEqual(['elicitation', 'elicitation.form'])
    expect(call).not.toHaveProperty('$mcp_parameters')
  })

  it("records a legacy initialize's _meta, not its params.capabilities", async () => {
    const initialize = {
      protocolVersion: LEGACY,
      capabilities: { roots: {} },
      clientInfo: { name: 'legacy', version: '1.0.0' },
      _meta: { [KEY]: { elicitation: {} } },
    }
    await post(v2LowLevel(), 'initialize', initialize, undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(sent('$mcp_initialize')[0].properties[PROPERTY]).toEqual(['elicitation', 'elicitation.form'])
  })

  it('puts it on the failed call and not on its exception', async () => {
    await post(v2HighLevel(), 'tools/call', { name: 'explode', arguments: {} }, { sampling: {} })

    expect(sent('$mcp_tool_call')[0].properties[PROPERTY]).toEqual(['sampling'])
    expect(sent('$exception')).toHaveLength(1)
    expect(sent('$exception')[0].properties).not.toHaveProperty(PROPERTY)
  })
})

describe('MCP SDK v1 in process', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  function v1HighLevel(): V1McpServer {
    const server = new V1McpServer({ name: 'docs', version: '1.0.0' })
    server.registerTool('search_docs', { description: 'Search the docs' }, searchDocs)
    instrument(server as unknown as MCPServerLike, fakePostHog())
    return server
  }

  function v1LowLevel(): V1Server {
    const server = new V1Server({ name: 'docs', version: '1.0.0' }, { capabilities: { tools: {}, resources: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [{ name: 'search_docs', inputSchema: { type: 'object' as const } }],
    }))
    server.setRequestHandler(CallToolRequestSchema, searchDocs)
    server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [] }))
    instrument(server as unknown as MCPServerLike, fakePostHog())
    return server
  }

  async function connect(server: V1McpServer | V1Server): Promise<Client> {
    const client = new Client({ name: 'probe', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    return client
  }

  it.each([
    ['McpServer', v1HighLevel],
    ['Server', v1LowLevel],
  ])('%s reads the key from _meta, request by request', async (_name, build) => {
    const client = await connect(build())

    await client.callTool({
      name: 'search_docs',
      arguments: {},
      _meta: { [KEY]: { roots: { listChanged: true } } },
    })
    await client.callTool({ name: 'search_docs', arguments: {} })
    await client.callTool({ name: 'search_docs', arguments: {}, _meta: { [KEY]: ['not', 'an', 'object'] } })
    await client.close()

    const calls = capture.getCaptures().filter((event) => event.event === '$mcp_tool_call')
    expect(calls.map((event) => event.properties[PROPERTY])).toEqual([['roots'], undefined, undefined])
    // The client's `initialize` declared capabilities, but not in `_meta`.
    const initialize = capture.getCaptures().find((event) => event.event === '$mcp_initialize')
    expect(initialize?.properties).not.toHaveProperty(PROPERTY)
  })

  it('records it on resource requests', async () => {
    const client = await connect(v1LowLevel())

    await client.request(
      { method: 'resources/list', params: { _meta: { [KEY]: { sampling: {} } } } },
      ListResourcesResultSchema
    )
    await client.close()

    const listing = capture.getCaptures().find((event) => event.event === '$mcp_resources_list')
    expect(listing?.properties[PROPERTY]).toEqual(['sampling'])
  })
})

// --- the custom dispatcher --------------------------------------------------

describe('PostHogMCP', () => {
  let capture: EventCapture
  let posthog: PostHogMCP

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
    posthog = new PostHogMCP('phc_test', { host: 'http://localhost', flushAt: 1, fetchRetryCount: 0 })
  })

  afterEach(async () => {
    await capture.stop()
    await posthog.shutdown()
  })

  const requestMeta = { [KEY]: { elicitation: { form: {} } } }
  const report = { feedbackType: 'other', summary: 'A note.', extras: {}, raw: {} } as never

  it.each([
    ['captureToolCall', '$mcp_tool_call', () => posthog.captureToolCall({ toolName: 'search_docs', requestMeta })],
    ['captureInitialize', '$mcp_initialize', () => posthog.captureInitialize({ requestMeta })],
    [
      'captureToolsList',
      '$mcp_tools_list',
      () => posthog.captureToolsList({ toolNames: ['search_docs'], requestMeta }),
    ],
    ['captureMissingCapability', '$mcp_missing_capability', () => posthog.captureMissingCapability({ requestMeta })],
    ['captureUnknownTool', '$mcp_unknown_tool', () => posthog.captureUnknownTool({ toolName: 'nope', requestMeta })],
    [
      'captureInputRequired',
      '$mcp_input_required',
      () => posthog.captureInputRequired({ toolName: 'search_docs', inputRequests: {}, requestMeta }),
    ],
    ['captureFeedback', '$mcp_feedback', () => posthog.captureFeedback({ report, requestMeta })],
  ])('%s records the capabilities the requestMeta declares', async (_method, eventName, captureIt) => {
    captureIt()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const event = capture.getCaptures().find((payload) => payload.event === eventName)
    expect(event?.properties[PROPERTY]).toEqual(['elicitation', 'elicitation.form'])
  })

  it('sends none without requestMeta, and none on the exception', async () => {
    posthog.captureToolCall({ toolName: 'search_docs' })
    posthog.captureToolCall({ toolName: 'explode', isError: true, error: new Error('boom'), requestMeta })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const [plain, failed] = capture.getCaptures().filter((payload) => payload.event === '$mcp_tool_call')
    expect(plain.properties).not.toHaveProperty(PROPERTY)
    expect(failed.properties[PROPERTY]).toEqual(['elicitation', 'elicitation.form'])
    const exception = capture.getCaptures().find((payload) => payload.event === '$exception')
    expect(exception?.properties).not.toHaveProperty(PROPERTY)
  })
})
