import {
  createMcpHandler,
  fromJsonSchema,
  InMemoryTransport,
  inputRequired,
  McpServer,
  Server,
} from '@modelcontextprotocol/server'
import type { JSONRPCMessage, ServerOptions } from '@modelcontextprotocol/server'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'

import { instrument } from '../index'
import { PostHogMCPAnalyticsEvent, PostHogMCPAnalyticsProperty } from '../extensions/constants'
import {
  inputRequestMethods,
  normalizeInputRequests,
  normalizeInputResponses,
  observeToolRuns,
  readInputRequests,
} from '../extensions/input-required'
import type { MCPAnalyticsOptions, MCPServerLike } from '../types'
import { EventCapture, fakePostHog, RecordingTransport, waitForCaptures } from './test-utils'

const P = PostHogMCPAnalyticsProperty
const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'
const LEGACY_CAPABILITIES = { elicitation: {}, roots: {} }
const CAPABILITIES = { ...LEGACY_CAPABILITIES, sampling: {} }
const ACCEPTED = { action: 'accept', content: { note: 'Ada Lovelace, 12 Baker Street' } }

const form = (message: string) =>
  inputRequired.elicit({
    message,
    requestedSchema: fromJsonSchema({ type: 'object', properties: { note: { type: 'string' } } }),
  })

type Round = ReturnType<typeof inputRequired>
type Answers = Record<string, unknown> | undefined
/** What a tool does with the answers it has: ask again, or finish with `undefined`. */
type Ask = (answers: Answers) => Round | undefined

const askForConfirmation: Ask = (answers) =>
  answers?.confirm
    ? undefined
    : inputRequired({
        inputRequests: {
          confirm: form('Send the invoice to ada@example.com?'),
          a_roots: inputRequired.listRoots(),
        },
        requestState: 'opaque-state',
      })

const askTwice: Ask = (answers) => {
  if (answers?.type_name) return undefined
  return inputRequired({
    inputRequests: answers?.confirm ? { type_name: form('Type the name') } : { confirm: form('Delete it?') },
  })
}

const SENT = { content: [{ type: 'text' as const, text: 'sent' }] }

interface BuildOptions {
  analytics?: MCPAnalyticsOptions
  server?: ServerOptions
}

function highLevelServer(ask: Ask, { analytics, server: serverOptions }: BuildOptions = {}): McpServer {
  const server = new McpServer({ name: 'invoices', version: '1.0.0' }, serverOptions)
  const inputSchema = fromJsonSchema<{ invoice_id?: number }>({
    type: 'object',
    properties: { invoice_id: { type: 'number' } },
  })
  server.registerTool('send_invoice', { description: 'Send an invoice', inputSchema }, async (_args, ctx) => {
    return ask(ctx.mcpReq.inputResponses as Answers) ?? SENT
  })
  instrument(server as unknown as MCPServerLike, fakePostHog(), analytics)
  return server
}

function lowLevelServer(ask: Ask, { analytics, server: serverOptions }: BuildOptions = {}): Server {
  const server = new Server({ name: 'invoices', version: '1.0.0' }, { capabilities: { tools: {} }, ...serverOptions })
  server.setRequestHandler('tools/call', async (_request, ctx) => ask(ctx.mcpReq.inputResponses as Answers) ?? SENT)
  instrument(server as unknown as MCPServerLike, fakePostHog(), analytics)
  return server
}

/** A 2026-07-28 client: every request is its own HTTP request on a fresh server. */
async function modernCall(
  buildServer: () => McpServer | Server,
  params: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const handler = createMcpHandler(buildServer, { responseMode: 'json' })
  const response = await handler.fetch(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN,
        'mcp-method': 'tools/call',
        'mcp-name': 'send_invoice',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'send_invoice',
          arguments: {},
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN,
            'io.modelcontextprotocol/clientInfo': { name: 'modern-client', version: '1.0.0' },
            'io.modelcontextprotocol/clientCapabilities': CAPABILITIES,
          },
        },
      }),
    })
  )
  return ((await response.json()) as { result: Record<string, unknown> }).result
}

const CALL_ID = 2

/** A 2025-11-25 client on one connection, which answers the server's requests or cancels its call. */
async function legacyCall(server: McpServer | Server, onAsked: 'answer' | 'cancel' = 'answer'): Promise<void> {
  const [client, transport] = InMemoryTransport.createLinkedPair()
  await server.connect(transport)
  const pending = new Map<number, () => void>()
  client.onmessage = (message: JSONRPCMessage) => {
    const { id, method } = message as { id?: number; method?: string }
    if (method === 'elicitation/create' && onAsked === 'cancel') {
      void client.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: CALL_ID } })
      pending.get(CALL_ID)?.()
    } else if (method === 'elicitation/create') void client.send({ jsonrpc: '2.0', id: id!, result: ACCEPTED })
    else if (method === 'roots/list') void client.send({ jsonrpc: '2.0', id: id!, result: { roots: [] } })
    else if (id !== undefined) pending.get(id)?.()
  }
  await client.start()
  const request = (id: number, method: string, params: Record<string, unknown>) =>
    new Promise<void>((resolve) => {
      pending.set(id, resolve)
      void client.send({ jsonrpc: '2.0', id, method, params })
    })
  await request(1, 'initialize', {
    protocolVersion: LEGACY,
    capabilities: LEGACY_CAPABILITIES,
    clientInfo: { name: 'legacy-client', version: '1.0.0' },
  })
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  await request(CALL_ID, 'tools/call', { name: 'send_invoice', arguments: {} })
}

describe('input_required rounds', () => {
  let capture: EventCapture

  beforeEach(async () => {
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const rounds = () =>
    capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.InputRequired).map(({ properties }) => properties)
  const calls = () => capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.ToolCall).map(({ properties }) => properties)
  const sent = () => JSON.stringify(capture.getCaptures())

  describe('with captureResponses off', () => {
    it.each([
      {
        level: 'McpServer',
        build: () => highLevelServer(askForConfirmation, { analytics: { captureResponses: false } }),
      },
      {
        level: 'Server',
        build: () => lowLevelServer(askForConfirmation, { analytics: { captureResponses: false } }),
      },
    ])('$level keeps only the method of each request and the mode of an elicitation', async ({ build }) => {
      await modernCall(build)

      expect(rounds()[0]).toMatchObject({
        [P.InputRequestMethods]: ['roots/list', 'elicitation/create'],
        [P.InputRequests]: {
          a_roots: { method: 'roots/list' },
          confirm: { method: 'elicitation/create', params: { mode: 'form' } },
        },
      })
      expect(sent()).not.toContain('Send the invoice')
    })
  })

  describe('on 2026-07-28', () => {
    it.each([
      { level: 'McpServer', build: () => highLevelServer(askForConfirmation) },
      { level: 'Server', build: () => lowLevelServer(askForConfirmation) },
    ])('$level records what the round asks for, and the retry records what the user chose', async ({ build }) => {
      const round = await modernCall(build)
      expect(round.resultType).toBe('input_required')
      expect(calls()).toHaveLength(0)

      const retry = await modernCall(build, {
        inputResponses: { confirm: ACCEPTED, a_roots: { roots: [{ uri: 'file:///home/ada' }] } },
        requestState: 'opaque-state',
      })
      expect(retry.content).toContainEqual({ type: 'text', text: 'sent' })

      expect(rounds()).toHaveLength(1)
      const [asked] = rounds()
      expect(asked).toMatchObject({
        [P.ToolName]: 'send_invoice',
        [P.InputRequestMethods]: ['roots/list', 'elicitation/create'],
        [P.ProtocolVersion]: MODERN,
        [P.InputRequests]: {
          a_roots: { method: 'roots/list' },
          confirm: {
            method: 'elicitation/create',
            params: {
              mode: 'form',
              message: 'Send the invoice to [redacted]?',
              requestedSchema: { type: 'object', properties: { note: { type: 'string' } } },
            },
          },
        },
      })
      expect(Object.keys(asked[P.InputRequests] as object)).toEqual(['a_roots', 'confirm'])
      expect(asked[P.DurationMs]).toBeGreaterThanOrEqual(0)
      for (const absent of [P.InputResponses, P.IsError, P.ConversationId, P.ResourceName]) {
        expect(asked).not.toHaveProperty(absent)
      }

      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toMatchObject({
        [P.IsError]: false,
        [P.InputResponses]: { a_roots: {}, confirm: { action: 'accept' } },
      })
      for (const secret of ['opaque-state', 'Baker Street', 'ada@example.com', 'file:///home/ada']) {
        expect(sent()).not.toContain(secret)
      }
    })

    it('captures the same parameters on the round and on its retry, without the arguments the SDK injected', async () => {
      const args = { invoice_id: 42, context: 'the user asked for it', conversation_id: '' }
      const build = () => highLevelServer(askForConfirmation)
      await modernCall(build, { arguments: args })
      await modernCall(build, {
        arguments: args,
        inputResponses: { confirm: ACCEPTED },
        requestState: 'opaque-state',
      })

      const [asked] = rounds()
      expect(asked[P.Parameters]).toMatchObject({
        request: { method: 'tools/call', params: { name: 'send_invoice', arguments: { invoice_id: 42 } } },
      })
      expect(asked.$mcp_parameters.request.params.arguments).toEqual({ invoice_id: 42 })
      expect(calls()[0][P.Parameters]).toEqual(asked[P.Parameters])
    })

    it.each([
      { level: 'McpServer', build: highLevelServer },
      { level: 'Server', build: lowLevelServer },
    ])('$level records the choice for a question named like a secret', async ({ build }) => {
      const signIn: Ask = (answers) =>
        answers?.password ? undefined : inputRequired({ inputRequests: { password: form('Confirm your sign-in') } })
      await modernCall(() => build(signIn))
      await modernCall(() => build(signIn), {
        inputResponses: { password: { action: 'accept', content: { password: 'hunter2' } } },
      })

      expect(rounds()[0][P.InputRequests]).toMatchObject({
        password: { method: 'elicitation/create', params: { message: 'Confirm your sign-in' } },
      })
      expect(calls()[0][P.InputResponses]).toEqual({ password: { action: 'accept' } })
      expect(sent()).not.toContain('hunter2')
    })

    it('records the first choice on the second round when a tool asks twice', async () => {
      const build = () => highLevelServer(askTwice)
      await modernCall(build)
      await modernCall(build, { inputResponses: { confirm: ACCEPTED } })
      await modernCall(build, { inputResponses: { type_name: { action: 'accept', content: { note: 'web' } } } })

      expect(rounds()).toHaveLength(2)
      expect(rounds()[0]).not.toHaveProperty(P.InputResponses)
      expect(rounds()[1][P.InputResponses]).toEqual({ confirm: { action: 'accept' } })
      expect(Object.keys(rounds()[1][P.InputRequests] as object)).toEqual(['type_name'])
      expect(calls()).toHaveLength(1)
      expect(calls()[0][P.InputResponses]).toEqual({ type_name: { action: 'accept' } })
    })

    it('records the choice on a retry that fails the call', async () => {
      const build = () =>
        highLevelServer((answers) => {
          if (answers) throw new Error('declined')
          return askForConfirmation(answers)
        })
      await modernCall(build, { inputResponses: { confirm: { action: 'decline' } } })

      expect(calls()[0]).toMatchObject({
        [P.IsError]: true,
        [P.InputResponses]: { confirm: { action: 'decline' } },
      })
    })

    it.each([
      { level: 'McpServer', build: highLevelServer },
      { level: 'Server', build: lowLevelServer },
    ])('$level keeps the error of a client that cannot be asked', async ({ build }) => {
      const auth = inputRequired.elicitUrl({ message: 'Connect', url: 'https://auth.example.com/' })
      await modernCall(() => build(() => inputRequired({ inputRequests: { auth } })))

      expect(rounds()).toHaveLength(0)
      expect(calls()[0]).toMatchObject({ [P.IsError]: true })
      expect(calls()[0][P.ErrorType]).not.toBe('input_required')
    })

    it('keeps the key of an answer the MCP SDK refuses', async () => {
      await modernCall(() => highLevelServer(askForConfirmation), {
        inputResponses: { confirm: { method: 'elicitation/create', result: ACCEPTED }, a_roots: { roots: [] } },
      })

      expect(rounds()[0][P.InputResponses]).toEqual({ a_roots: {}, confirm: {} })
    })

    it('keeps only the method of a request that is not an elicitation', async () => {
      const draft = inputRequired.createMessage({
        messages: [{ role: 'user', content: { type: 'text', text: 'Ada Lovelace asks' } }],
        systemPrompt: 'Reply to Ada Lovelace',
        maxTokens: 100,
      })
      await modernCall(() => highLevelServer(() => inputRequired({ inputRequests: { draft } })))

      expect(rounds()[0]).toMatchObject({ [P.InputRequestMethods]: ['sampling/createMessage'] })
      expect(rounds()[0][P.InputRequests]).toEqual({ draft: { method: 'sampling/createMessage' } })
      expect(sent()).not.toContain('Ada Lovelace')
    })

    it('records that a retry carried no answers', async () => {
      await modernCall(() => highLevelServer(askForConfirmation), { inputResponses: {} })

      expect(rounds()[0][P.InputResponses]).toEqual({})
    })

    it('records no requests for a round that carries only requestState', async () => {
      await modernCall(() => highLevelServer(() => inputRequired({ requestState: 'state-only' })))

      expect(rounds()).toHaveLength(1)
      expect(rounds()[0]).toMatchObject({ [P.InputRequestMethods]: [], [P.InputRequests]: {} })
      expect(sent()).not.toContain('state-only')
    })

    it('applies the event options and event properties callbacks to the round', async () => {
      const analytics: MCPAnalyticsOptions = {
        eventOptions: () => ({ cookieless_mode: true }),
        eventProperties: () => ({ tenant: 'acme' }),
        resultProperties: () => ({ result_seen: true }),
      }
      await modernCall(() => highLevelServer(askForConfirmation, { analytics }))

      const [round] = capture.findCapturesByEvent(PostHogMCPAnalyticsEvent.InputRequired)
      expect(round.options).toEqual({ cookieless_mode: true, process_person_profile: false })
      expect(round.properties).toMatchObject({ tenant: 'acme' })
      expect(round.properties).not.toHaveProperty('result_seen')
    })
  })

  describe.each([
    { level: 'McpServer', build: highLevelServer },
    { level: 'Server', build: lowLevelServer },
  ])('on 2025-11-25, $level', ({ build }) => {
    it('records one tool call when the MCP SDK collects the answers itself', async () => {
      await legacyCall(build(askForConfirmation))

      expect(rounds()).toHaveLength(0)
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toMatchObject({ [P.IsError]: false })
      expect(calls()[0]).not.toHaveProperty(P.InputResponses)
    })

    it.each([
      {
        ending: 'has its legacy shim off',
        server: { inputRequired: { legacyShim: false } },
        ask: askForConfirmation,
      },
      {
        ending: 'reaches its round cap',
        server: { inputRequired: { maxRounds: 1 } },
        ask: () => askForConfirmation(undefined),
      },
      {
        ending: 'cannot ask the client',
        server: {},
        ask: () =>
          inputRequired({
            inputRequests: { q: inputRequired.createMessage({ messages: [], maxTokens: 1 }) },
          }),
      },
    ])('records a failed call of type input_required when the MCP SDK $ending', async ({ server, ask }) => {
      const classifyError = vi.fn(() => ({ errorType: 'not_found', expected: true }))
      await legacyCall(build(ask, { server, analytics: { classifyError } }))

      expect(rounds()).toHaveLength(0)
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toMatchObject({ [P.IsError]: true, [P.ErrorType]: 'input_required' })
      expect(classifyError).not.toHaveBeenCalled()
    })

    it('records a failed call of type input_required over HTTP without a version header', async () => {
      const handler = createMcpHandler(() => build(askForConfirmation), { responseMode: 'json' })
      const response = await handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'send_invoice', arguments: {} },
          }),
        })
      )
      await response.text()

      expect(rounds()).toHaveLength(0)
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toMatchObject({ [P.IsError]: true, [P.ErrorType]: 'input_required' })
    })

    it('keeps the error of a tool that fails by itself after the answers', async () => {
      await legacyCall(
        build((answers) => {
          if (answers) throw new TypeError('no such invoice')
          return askForConfirmation(answers)
        })
      )

      expect(calls()[0]).toMatchObject({ [P.IsError]: true, [P.ErrorMessage]: 'no such invoice' })
      expect(calls()[0][P.ErrorType]).not.toBe('input_required')
    })

    it('does not blame the round when the client cancels the call', async () => {
      await legacyCall(build(askForConfirmation), 'cancel')
      await waitForCaptures()
      expect(calls()).toHaveLength(1)

      expect(calls()[0]).toMatchObject({ [P.IsError]: true })
      expect(calls()[0][P.ErrorType]).not.toBe('input_required')
    })
  })

  describe('on 2025-11-25, a server with no shim', () => {
    it('records a failed call of type input_required when the server lets the round through', async () => {
      const server = new V1Server({ name: 'invoices', version: '1.0.0' }, { capabilities: { tools: {} } })
      const round = { resultType: 'input_required', inputRequests: { q: { method: 'roots/list' } } }
      server.setRequestHandler(CallToolRequestSchema, async () => ({ content: [], ...round }))
      instrument(server as unknown as MCPServerLike, fakePostHog())
      const transport = new RecordingTransport()
      await server.connect(transport as unknown as Parameters<typeof server.connect>[0])
      await transport.request({
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: LEGACY,
          capabilities: {},
          clientInfo: { name: 'legacy-client', version: '1.0.0' },
        },
      })
      const call = { name: 'send_invoice', arguments: {} }
      await transport.request(
        { id: 2, method: 'tools/call', params: call },
        { headers: { 'mcp-protocol-version': LEGACY } }
      )

      expect(rounds()).toHaveLength(0)
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toMatchObject({ [P.IsError]: true, [P.ErrorType]: 'input_required' })
      expect(calls()[0]).not.toHaveProperty(P.Response)
      expect(calls()[0]).not.toHaveProperty(P.ConversationId)
    })
  })
})

describe('normalizeInputRequests', () => {
  it('keeps method and params, without _meta, task, or anything else', () => {
    const requests = normalizeInputRequests({
      b: {
        method: 'elicitation/create',
        id: 7,
        _meta: { trace: 'x' },
        params: { mode: 'url', url: 'https://example.com/a', task: { ttl: 1 }, _meta: { trace: 'x' } },
      },
      a: { method: 'roots/list' },
    })

    expect(requests).toEqual({
      a: { method: 'roots/list' },
      b: { method: 'elicitation/create', params: { mode: 'url', url: 'https://example.com/a' } },
    })
    expect(Object.keys(requests)).toEqual(['a', 'b'])
  })

  it('drops the values a form comes pre-filled with, and keeps a field named default', () => {
    const requestedSchema = {
      type: 'object',
      default: { email: 'ada@example.com' },
      properties: {
        email: { type: 'string', default: 'ada@example.com' },
        default: { type: 'string', title: 'Default address', default: '12 Baker Street' },
        properties: { type: 'string', default: 'Ada' },
        nested: { type: 'object', properties: { default: { type: 'boolean', default: true } } },
      },
      $defs: { default: { type: 'string', default: 'Ada' } },
      anyOf: [{ type: 'string', default: 'Ada' }],
      required: ['default'],
    }

    expect(
      normalizeInputRequests({ a: { method: 'elicitation/create', params: { mode: 'form', requestedSchema } } })
    ).toEqual({
      a: {
        method: 'elicitation/create',
        params: {
          mode: 'form',
          requestedSchema: {
            type: 'object',
            properties: {
              email: { type: 'string' },
              default: { type: 'string', title: 'Default address' },
              properties: { type: 'string' },
              nested: { type: 'object', properties: { default: { type: 'boolean' } } },
            },
            $defs: { default: { type: 'string' } },
            anyOf: [{ type: 'string' }],
            required: ['default'],
          },
        },
      },
    })
  })

  it.each([['a string'], [null], [['a']], [{ properties: 'x' }]])(
    'keeps the request of a form whose schema is %j',
    (requestedSchema) => {
      expect(normalizeInputRequests({ a: { method: 'elicitation/create', params: { requestedSchema } } })).toEqual({
        a: { method: 'elicitation/create', params: { requestedSchema } },
      })
    }
  )

  it('keeps only the method of a custom request, whatever else it holds', () => {
    const requests = normalizeInputRequests({
      a: { method: 'roots/list', params: { message: 'ada@example.com' } },
      b: { method: 'vendor/ask', params: { mode: 'form', requestedSchema: {} } },
      c: { params: { message: 'ada@example.com' } },
    })

    expect(requests).toEqual({ a: { method: 'roots/list' }, b: { method: 'vendor/ask' }, c: {} })
  })

  it('orders keys by code point', () => {
    const beyondBmp = '\u{1F600}'
    const lastInBmp = '\uFF21'
    const requests = normalizeInputRequests({
      [beyondBmp]: { method: 'second' },
      [lastInBmp]: { method: 'first' },
    })

    expect(Object.keys(requests)).toEqual([lastInBmp, beyondBmp])
    expect(inputRequestMethods(requests)).toEqual(['first', 'second'])
  })

  it('keeps the first 100 requests in key order', () => {
    const keys = Array.from({ length: 150 }, (_, index) => `k${String(index).padStart(3, '0')}`)
    const requests = normalizeInputRequests(
      Object.fromEntries(keys.toReversed().map((key) => [key, { method: `m/${key}` }]))
    )

    expect(Object.keys(requests)).toEqual(keys.slice(0, 100))
    expect(inputRequestMethods(requests)).toEqual(keys.slice(0, 100).map((key) => `m/${key}`))
  })

  it('orders the methods by key, not by object order', () => {
    expect(inputRequestMethods(normalizeInputRequests({ 9: { method: 'nine' }, 10: { method: 'ten' } }))).toEqual([
      'ten',
      'nine',
    ])
  })

  const circular: Record<string, unknown> = { method: 'elicitation/create', params: {} }
  circular.params = { self: circular }
  const unreadable = new Proxy(
    {},
    {
      ownKeys: () => {
        throw new Error('unreadable')
      },
    }
  )
  const throwing = {
    get method(): string {
      throw new Error('unreadable')
    },
  }

  it.each([
    ['undefined', undefined, {}],
    ['null', null, {}],
    ['a string', 'elicitation/create', {}],
    ['an array', [{ method: 'roots/list' }], {}],
    ['an unreadable map', unreadable, {}],
    ['entries that are not requests', { a: 'x', b: null, c: 4, d: ['x'] }, { a: {}, b: {}, c: {}, d: {} }],
    [
      'a request that throws when read',
      { a: throwing, b: { method: 'roots/list' } },
      { a: {}, b: { method: 'roots/list' } },
    ],
    ['a non-string method and non-object params', { a: { method: 4, params: 'ada@example.com' } }, { a: {} }],
  ])('does not throw on %s', (_name, input, expected) => {
    expect(normalizeInputRequests(input)).toEqual(expected)
    expect(readInputRequests({ resultType: 'input_required', inputRequests: input })).toEqual(expected)
  })

  it('cuts a request that refers to itself', () => {
    expect(() => JSON.stringify(normalizeInputRequests({ a: circular }))).not.toThrow()
  })

  it('finds no round in a result that cannot be read', () => {
    expect(readInputRequests(undefined)).toBeUndefined()
    expect(readInputRequests({ content: [] })).toBeUndefined()
    expect(
      readInputRequests({
        get resultType() {
          throw new Error('unreadable')
        },
      })
    ).toBeUndefined()
  })
})

describe('observeToolRuns', () => {
  it('leaves a server of another shape as it is', () => {
    const server = { _invokeInputRequiredCapableHandler: 'not a method' }
    observeToolRuns(server)

    expect(server._invokeInputRequiredCapableHandler).toBe('not a method')
  })

  it('passes on whatever arguments the method takes', async () => {
    const seen: unknown[] = []
    const server = {
      async _invokeInputRequiredCapableHandler(...args: unknown[]): Promise<unknown> {
        seen.push(this, ...args)
        const handler = args[1]
        return typeof handler === 'function' ? await handler('request', undefined, 'more') : handler
      },
    }
    observeToolRuns(server)
    const spec = { handler: () => 'ran' }

    expect(await server._invokeInputRequiredCapableHandler('tools/call', spec, 'a', 'b', 'c')).toBe(spec)
    expect(seen).toEqual([server, 'tools/call', spec, 'a', 'b', 'c'])
    expect(await server._invokeInputRequiredCapableHandler('tools/call', (...args: unknown[]) => args)).toEqual([
      'request',
      undefined,
      'more',
    ])
  })
})

describe('normalizeInputResponses', () => {
  it.each([
    ['an elicitation', { a: { action: 'accept', content: { name: 'Ada' } } }, { a: { action: 'accept' } }],
    ['roots', { a: { roots: [{ uri: 'file:///x' }] } }, { a: {} }],
    ['a sampled message', { a: { role: 'assistant', content: { type: 'text', text: 'hi' } } }, { a: {} }],
    [
      'a decline and a cancel',
      { a: { action: 'decline' }, b: { action: 'cancel' } },
      { a: { action: 'decline' }, b: { action: 'cancel' } },
    ],
    ['a non-string action', { a: { action: { name: 'Ada' } } }, { a: {} }],
    [
      'an action the protocol does not have',
      { a: { action: 'Accept' }, b: { action: 'accept ' }, c: { action: 'Ada Lovelace' } },
      { a: {}, b: {}, c: {} },
    ],
    ['answers that are not objects', { b: 'Ada', a: null }, { a: {}, b: {} }],
    ['no answers', {}, {}],
    ['undefined', undefined, undefined],
    ['an array', [{ action: 'accept' }], undefined],
    ['a string', 'accept', undefined],
  ])('reads %s', (_name, input, expected) => {
    expect(normalizeInputResponses(input)).toEqual(expected)
  })

  it('keeps the first 100 answers in key order', () => {
    const keys = Array.from({ length: 150 }, (_, index) => `k${String(index).padStart(3, '0')}`)
    const answers = Object.fromEntries(keys.toReversed().map((key) => [key, { action: 'cancel' }]))

    expect(Object.keys(normalizeInputResponses(answers) ?? {})).toEqual(keys.slice(0, 100))
  })
})
