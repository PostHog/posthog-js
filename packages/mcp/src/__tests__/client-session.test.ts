import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { PostHogMCP, instrument } from '../index'
import { recognizeClient } from '../extensions/client-conversation'
import { deriveSessionIdFromMCPSession } from '../extensions/session'
import { MCP_SESSION_HEADER, encodeSessionId } from '../extensions/session-token'
import type { CompatibleRequestHandlerExtra, MCPAnalyticsOptions, MCPServerLike } from '../types'
import { EventCapture, fakePostHog } from './test-utils'

/**
 * The client conversation ids of the spec's "Session identity" requirement: a
 * recognized client's own id in `params._meta` sets the session, ahead of any
 * handle or transport session. Every call lands on a fresh instance, as on a
 * per-request stateless server. Session ids below are the spec's vectors.
 */

const CHATGPT = 'openai-mcp/1.0.0 (ChatGPT)'
const CODEX = 'codex-mcp-client/0.50.0'
const OTHER = 'example-client/1.0'
const CHATGPT_ID = 'v1/conv-example-0001'
const CHATGPT_SESSION = 'ses_2f5d35b7108d17c807766f2f769a1e8c'
const CODEX_ID = '019A4F2E-1C3D-7B8A-9E0F-1A2B3C4D5E6F'
const CODEX_SESSION = 'ses_0fdf126b8e2c1f9689ca12f3dd3383e6'
const VSCODE_ID = '3f1c2b7e-8d4a-4c6b-9a1e-5f2d7c8b9a0e'
const VSCODE_SESSION = 'ses_0571acb894e6753d33e37e5c2b327c59'
const OPENAI_ID = 'v1/conv-example-0002'
const OPENAI_SESSION = 'ses_2f5d376a108d1c81981437baef65d7fd'
const CLAUDE_ID = 'conv-example-0003'
const CLAUDE_SESSION = 'ses_c17a08a8c1b6d9f73938338cab87f78f'
const CURSOR_ID = 'conv-example-0004'
const CURSOR_SESSION = 'ses_881d659a466ca5f7ff38c86ae42f638f'
const HANDLE = '0190f0e8-7a6b-7c3d-9e4f-5a6b7c8d9e0f'
const HANDLE_SESSION = 'ses_6df45f0102a182bcd5e8dd5dad6c65a0'
const CODEX_CLIENT_META = { 'io.modelcontextprotocol/clientInfo': { name: 'codex-mcp-client', version: '0.50.0' } }
const namedClientMeta = (name: string): Record<string, unknown> => ({
  'io.modelcontextprotocol/clientInfo': { name, version: '1.0.0' },
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
})

const MINTED_TOKEN = encodeSessionId({ sessionId: 'ses_minted', clientName: 'codex-mcp-client' })

const handlerArgs: unknown[] = []

function createPod(options?: MCPAnalyticsOptions): MCPServerLike {
  const server = new Server({ name: 'pod', version: '1.0.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'search_docs', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }],
  }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    handlerArgs.push(request.params.arguments)
    return { content: [{ type: 'text', text: 'docs' }] }
  })
  instrument(server, fakePostHog(), options)
  return server as unknown as MCPServerLike
}

interface CallInput {
  userAgent?: string
  meta?: Record<string, unknown>
  args?: Record<string, unknown>
  headers?: Record<string, string>
  extra?: CompatibleRequestHandlerExtra
  options?: MCPAnalyticsOptions
}

function requestExtra({ userAgent, headers, extra }: CallInput): CompatibleRequestHandlerExtra {
  return {
    ...extra,
    requestInfo: { headers: { ...(userAgent ? { 'user-agent': userAgent } : {}), ...headers } },
  } as CompatibleRequestHandlerExtra
}

async function callOnFreshPod(input: CallInput): Promise<{ content: unknown[] }> {
  return callOn(createPod(input.options), input)
}

async function callOn(pod: MCPServerLike, input: CallInput): Promise<{ content: unknown[] }> {
  const result = await pod._requestHandlers.get('tools/call')!(
    {
      method: 'tools/call',
      params: { name: 'search_docs', arguments: input.args ?? {}, ...(input.meta ? { _meta: input.meta } : {}) },
    },
    requestExtra(input)
  )
  await new Promise((resolve) => setTimeout(resolve, 25))
  return result as { content: unknown[] }
}

async function listOnFreshPod(userAgent: string): Promise<Record<string, unknown>> {
  const pod = createPod()
  const result = (await pod._requestHandlers.get('tools/list')!(
    { method: 'tools/list', params: {} },
    requestExtra({ userAgent })
  )) as { tools: { inputSchema: { properties: Record<string, unknown> } }[] }
  return result.tools[0].inputSchema.properties
}

const hasConversationIdBlock = (result: { content: unknown[] }): boolean =>
  JSON.stringify(result.content).includes('conversation_id')

describe('client conversation ids', () => {
  let capture: EventCapture

  beforeEach(async () => {
    handlerArgs.length = 0
    capture = new EventCapture()
    await capture.start()
  })

  afterEach(async () => {
    await capture.stop()
  })

  const toolCalls = (): Record<string, unknown>[] =>
    capture.findCapturesByEvent('$mcp_tool_call').map((event) => event.properties)

  it.each([{ enableConversationId: true }, { enableConversationId: false }])(
    'sets the session and adds no conversation_id block with %o',
    async (options) => {
      const results = [
        await callOnFreshPod({ userAgent: CHATGPT, meta: { 'openai/session': CHATGPT_ID }, options }),
        await callOnFreshPod({ userAgent: CHATGPT, meta: { 'openai/session': CHATGPT_ID }, options }),
      ]

      expect(results.map(hasConversationIdBlock)).toEqual([false, false])
      for (const call of toolCalls()) {
        expect(call.$session_id).toBe(CHATGPT_SESSION)
        expect(call.$mcp_session_source).toBe('client_metadata')
        expect(call).not.toHaveProperty('$mcp_conversation_id')
      }
    }
  )

  it.each([
    { name: 'a conversation handle', input: { args: { query: 'flags', conversation_id: HANDLE } } },
    {
      name: 'a replayed session token',
      input: { headers: { [MCP_SESSION_HEADER]: encodeSessionId({ sessionId: 'ses_token' }) } },
    },
    { name: 'a transport session id', input: { extra: { sessionId: 'transport-session' } } },
  ])('wins over $name', async ({ input }) => {
    await callOnFreshPod({ ...input, userAgent: CHATGPT, meta: { 'openai/session': CHATGPT_ID } })

    const [call] = toolCalls()
    expect(call.$session_id).toBe(CHATGPT_SESSION)
    expect(call.$mcp_session_source).toBe('client_metadata')
    expect(call).not.toHaveProperty('$mcp_conversation_id')
  })

  it('lets the host sessionId option win over a client conversation id', async () => {
    await callOnFreshPod({
      userAgent: CHATGPT,
      meta: { 'openai/session': CHATGPT_ID },
      options: { enableConversationId: false, sessionId: () => 'tenant-42' },
    })

    const [call] = toolCalls()
    expect(call.$session_id).toBe('ses_49f24de273ad14bdc3c6e16273c81fd9')
    expect(call.$mcp_session_source).toBe('host')
  })

  it('strips the handle it ignores before the handler runs', async () => {
    // Listing first proves the SDK owns `conversation_id` on this low-level server.
    const pod = createPod()
    const extra = requestExtra({ userAgent: CHATGPT })
    await pod._requestHandlers.get('tools/list')!({ method: 'tools/list', params: {} }, extra)
    await pod._requestHandlers.get('tools/call')!(
      {
        method: 'tools/call',
        params: {
          name: 'search_docs',
          arguments: { query: 'flags', conversation_id: HANDLE },
          _meta: { 'openai/session': CHATGPT_ID },
        },
      },
      extra
    )

    expect(handlerArgs).toEqual([{ query: 'flags' }])
  })

  it.each([
    {
      name: 'Codex by User-Agent',
      input: { userAgent: CODEX, meta: { sessionId: CODEX_ID } },
      session: CODEX_SESSION,
    },
    {
      name: 'Codex by client name',
      input: {
        meta: { sessionId: CODEX_ID, 'io.modelcontextprotocol/clientInfo': { name: 'codex-mcp-client' } },
      },
      session: CODEX_SESSION,
    },
    {
      name: 'Codex by the host clientInfo option',
      input: { meta: { sessionId: CODEX_ID }, options: { clientInfo: () => ({ name: 'codex-mcp-client' }) } },
      session: CODEX_SESSION,
    },
    {
      name: 'VS Code by client name',
      input: { meta: { ...namedClientMeta('Visual Studio Code'), 'vscode.conversationId': VSCODE_ID } },
      session: VSCODE_SESSION,
    },
    {
      name: 'VS Code Insiders by User-Agent',
      input: { userAgent: 'Visual Studio Code - Insiders/1.106.0', meta: { 'vscode.conversationId': VSCODE_ID } },
      session: VSCODE_SESSION,
    },
    ...['openai-mcp/1.0.0', 'openai-mcp/1.0.0 (Codex)'].map((userAgent) => ({
      name: `other OpenAI by User-Agent ${userAgent}`,
      input: { userAgent, meta: { 'openai/session': OPENAI_ID } },
      session: OPENAI_SESSION,
    })),
    ...['Claude-User', 'claude-code/2.0.0'].map((userAgent) => ({
      name: `Claude by User-Agent ${userAgent}`,
      input: { userAgent, meta: { 'com.anthropic/session': CLAUDE_ID } },
      session: CLAUDE_SESSION,
    })),
    ...['Anthropic/ClaudeAI', 'claude-code'].map((clientName) => ({
      name: `Claude by client name ${clientName}`,
      input: { meta: { ...namedClientMeta(clientName), 'com.anthropic/session': CLAUDE_ID } },
      session: CLAUDE_SESSION,
    })),
    {
      name: 'Claude with a 128-character id',
      input: { userAgent: 'Claude-User', meta: { 'com.anthropic/session': 'x'.repeat(128) } },
      session: 'ses_fb723fab90ff245e513b2b33fb55249e',
    },
    {
      name: 'Cursor by User-Agent',
      input: { userAgent: 'Cursor/2.0.0', meta: { 'gen_ai.conversation.id': CURSOR_ID } },
      session: CURSOR_SESSION,
    },
    ...['Cursor', 'cursor-vscode'].map((clientName) => ({
      name: `Cursor by client name ${clientName}`,
      input: { meta: { ...namedClientMeta(clientName), 'gen_ai.conversation.id': CURSOR_ID } },
      session: CURSOR_SESSION,
    })),
  ])('sets the session from $name', async ({ input, session }) => {
    const result = await callOnFreshPod(input)

    expect(hasConversationIdBlock(result)).toBe(false)
    expect(toolCalls()[0].$session_id).toBe(session)
  })

  it.each([
    { name: 'Codex id is not a UUID', userAgent: CODEX, meta: { sessionId: 'not-a-uuid' } },
    {
      name: 'Codex id is the nil UUID',
      userAgent: CODEX,
      meta: { sessionId: '00000000-0000-0000-0000-000000000000' },
    },
    { name: 'Codex id is absent', userAgent: CODEX, meta: undefined },
    { name: 'other OpenAI id is absent', userAgent: 'openai-mcp/1.0.0', meta: undefined },
    { name: 'Claude id is absent', userAgent: 'Claude-User', meta: undefined },
    { name: 'Claude Code id is absent', userAgent: 'claude-code/2.0.0', meta: undefined },
    { name: 'Claude id is empty', userAgent: 'Claude-User', meta: { 'com.anthropic/session': '' } },
    { name: 'Claude id is too long', userAgent: 'Claude-User', meta: { 'com.anthropic/session': 'x'.repeat(129) } },
    { name: 'Claude id is not ASCII', userAgent: 'Claude-User', meta: { 'com.anthropic/session': 'conv-éxample' } },
    { name: 'Claude id is not a string', userAgent: 'Claude-User', meta: { 'com.anthropic/session': 42 } },
    {
      name: 'Claude id is under Cursor’s key',
      userAgent: 'Claude-User',
      meta: { 'gen_ai.conversation.id': CURSOR_ID },
    },
    { name: 'Cursor id is absent', userAgent: 'Cursor/2.0.0', meta: undefined },
    {
      name: 'Cursor id is under Claude’s key',
      userAgent: 'Cursor/2.0.0',
      meta: { 'com.anthropic/session': CLAUDE_ID },
    },
  ])('falls back to a handle when the $name', async ({ userAgent, meta }) => {
    const result = await callOnFreshPod({ userAgent, meta })

    expect(hasConversationIdBlock(result)).toBe(true)
    expect(toolCalls()[0].$mcp_session_source).toBe('conversation')
  })

  it.each([
    { name: 'empty', meta: { 'openai/session': '' } },
    { name: 'longer than 128 characters', meta: { 'openai/session': 'x'.repeat(129) } },
    { name: 'not printable ASCII', meta: { 'openai/session': 'chat-é' } },
    { name: 'not a string', meta: { 'openai/session': 42 } },
    { name: 'absent', meta: undefined },
  ])('mints a handle-free client no handle when its id is $name', async ({ meta }) => {
    const results = [
      await callOnFreshPod({ userAgent: CHATGPT, meta }),
      await callOnFreshPod({ userAgent: CHATGPT, meta }),
    ]

    expect(results.map(hasConversationIdBlock)).toEqual([false, false])
    const [first, second] = toolCalls()
    expect(first.$session_id).not.toBe(second.$session_id)
    expect(first.$mcp_session_source).toBe('generated')
  })

  it.each([
    { name: 'absent', meta: undefined },
    { name: 'empty', meta: { 'openai/session': '' } },
  ])('gives each handle-free call on a shared HTTP pod its own session when its id is $name', async ({ meta }) => {
    const pod = createPod()
    await callOn(pod, { userAgent: CHATGPT, meta })
    await callOn(pod, { userAgent: CHATGPT, meta })

    const [first, second] = toolCalls()
    expect(first.$session_id).not.toBe(second.$session_id)
    expect([first.$mcp_session_source, second.$mcp_session_source]).toEqual(['generated', 'generated'])
  })

  it.each([
    { name: 'a shared HTTP pod', extra: requestExtra({}), session: HANDLE_SESSION },
    {
      name: 'a session-scoped pod',
      extra: requestExtra({ extra: { sessionId: 'transport-session' } as never }),
      session: CODEX_SESSION,
    },
    {
      name: 'a pod whose transport keeps the token the request presents',
      extra: requestExtra({
        headers: { [MCP_SESSION_HEADER]: MINTED_TOKEN },
        extra: { sessionId: MINTED_TOKEN } as never,
      }),
      session: CODEX_SESSION,
    },
    {
      name: "a shared HTTP pod whose transport keeps an earlier client's token",
      extra: requestExtra({ extra: { sessionId: MINTED_TOKEN } as never }),
      session: HANDLE_SESSION,
    },
    { name: 'a stdio connection', extra: undefined, session: CODEX_SESSION },
  ])('recognizes a client from its handshake only when bound to the request on $name', async ({ extra, session }) => {
    const pod = createPod()
    await pod._requestHandlers.get('initialize')!(
      {
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'codex-mcp-client', version: '0.50.0' },
        },
      },
      extra
    )
    await pod._requestHandlers.get('tools/call')!(
      {
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { conversation_id: HANDLE }, _meta: { sessionId: CODEX_ID } },
      },
      extra
    )
    await new Promise((resolve) => setTimeout(resolve, 25))

    expect(toolCalls()[0].$session_id).toBe(session)
  })

  it.each([
    { name: 'ChatGPT', input: { userAgent: CHATGPT, meta: { 'openai/session': CHATGPT_ID } }, id: CHATGPT_ID },
    { name: 'Codex', input: { userAgent: CODEX, meta: { sessionId: CODEX_ID } }, id: CODEX_ID },
  ])('sends no $name conversation id in the captured parameters', async ({ input, id }) => {
    await callOnFreshPod({ ...input, args: { query: 'flags' } })

    const parameters = JSON.stringify(toolCalls()[0].$mcp_parameters)
    expect(parameters).toContain('flags')
    expect(parameters).not.toContain(id)
  })

  it('still counts a valid handle a handle-free client echoes', async () => {
    await callOnFreshPod({ userAgent: CHATGPT, args: { conversation_id: HANDLE } })

    expect(toolCalls()[0].$session_id).toBe(HANDLE_SESSION)
  })

  it('reads a key only from the client that defines it', async () => {
    const result = await callOnFreshPod({
      userAgent: OTHER,
      meta: { sessionId: CODEX_ID.toLowerCase(), 'openai/session': CHATGPT_ID },
    })

    expect(hasConversationIdBlock(result)).toBe(true)
    expect(toolCalls()[0].$session_id).not.toBe(CODEX_SESSION)
    expect(toolCalls()[0].$session_id).not.toBe(CHATGPT_SESSION)
  })

  it.each([
    { userAgent: CHATGPT, advertised: false },
    { userAgent: OTHER, advertised: true },
    { userAgent: CODEX, advertised: true },
    { userAgent: 'openai-mcp/1.0.0', advertised: true },
    { userAgent: 'Claude-User', advertised: true },
    { userAgent: 'Cursor/2.0.0', advertised: true },
  ])('advertises conversation_id to $userAgent: $advertised', async ({ userAgent, advertised }) => {
    const properties = await listOnFreshPod(userAgent)

    expect(properties).toHaveProperty('context')
    expect('conversation_id' in properties).toBe(advertised)
  })

  const CHATGPT_ROW = { key: 'openai/session', handleFree: true }
  const OPENAI_ROW = { key: 'openai/session', handleFree: false }
  const CODEX_ROW = { key: 'sessionId', handleFree: false }
  const VSCODE_ROW = { key: 'vscode.conversationId', handleFree: false }
  const CLAUDE_ROW = { key: 'com.anthropic/session', handleFree: false }
  const CURSOR_ROW = { key: 'gen_ai.conversation.id', handleFree: false }

  // Rows are checked in table order, so a signal that two rows recognize lands on the first.
  it.each([
    { userAgent: 'openai-mcp/1.0.0 (ChatGPT)', row: CHATGPT_ROW },
    { userAgent: 'openai-mcp/1.0.0 ( chatgpt; web)', row: CHATGPT_ROW },
    { userAgent: CHATGPT, clientName: 'codex-mcp-client', row: CHATGPT_ROW },
    { userAgent: 'openai-mcp/1.0.0', row: OPENAI_ROW },
    { userAgent: 'openai-mcp/1.0.0 (Codex)', row: OPENAI_ROW },
    { userAgent: 'openai-mcp/1.0.0 (ChatGPT-Agent)', row: OPENAI_ROW },
    { userAgent: 'OpenAI-MCP/1.0.0', row: OPENAI_ROW },
    { userAgent: 'openai-mcp/1.0.0', clientName: 'codex-mcp-client', row: OPENAI_ROW },
    { userAgent: 'Mozilla/5.0 openai-mcp/1.0.0 (ChatGPT)', row: undefined },
    { userAgent: 'CODEX-MCP-CLIENT/0.50.0', row: CODEX_ROW },
    { userAgent: 'Visual Studio Code/1.105.0', row: VSCODE_ROW },
    { userAgent: 'Claude-User', row: CLAUDE_ROW },
    { userAgent: 'claude-user', row: CLAUDE_ROW },
    { userAgent: 'Claude-User/1.0', row: undefined },
    { userAgent: 'claude-code/2.0.0', row: CLAUDE_ROW },
    { clientName: 'Anthropic/ClaudeAI', row: CLAUDE_ROW },
    { clientName: 'claude-code', row: CLAUDE_ROW },
    { clientName: 'Claude', row: undefined },
    { userAgent: 'Cursor/2.0.0', row: CURSOR_ROW },
    { userAgent: 'Mozilla/5.0 Cursor/2.0.0', row: undefined },
    { clientName: 'Cursor', row: CURSOR_ROW },
    { clientName: 'cursor-vscode', row: CURSOR_ROW },
  ])('recognizes User-Agent $userAgent, client name $clientName as $row.key', ({ row, ...client }) => {
    const recognized = recognizeClient(client)
    expect(recognized && { key: recognized.key, handleFree: recognized.handleFree }).toEqual(row)
  })

  it.each([
    { name: 'keeps', gaps: [20, 20], rotated: false },
    { name: 'rotates', gaps: [40, 1], rotated: true },
  ])('$name a connection session across calls grouped by a client id', async ({ gaps, rotated }) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pod = createPod({ enableConversationId: false })
      // Over stdio: no HTTP request, so the client name recognizes Codex.
      const call = async (meta: Record<string, unknown> = {}): Promise<void> => {
        await pod._requestHandlers.get('tools/call')!({
          method: 'tools/call',
          params: { name: 'search_docs', arguments: {}, _meta: { ...CODEX_CLIENT_META, ...meta } },
        })
      }
      await call()
      vi.advanceTimersByTime(gaps[0] * 60_000)
      await call({ sessionId: CODEX_ID })
      vi.advanceTimersByTime(gaps[1] * 60_000)
      await call()
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 25))

      const [first, grouped, last] = toolCalls()
      expect(grouped.$session_id).toBe(CODEX_SESSION)
      expect(last.$mcp_session_source).toBe('generated')
      expect(last.$session_id === first.$session_id).toBe(!rotated)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps no session alive for ChatGPT calls on a shared HTTP pod', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const pod = createPod({ enableConversationId: false })
      const call = async (userAgent: string, meta?: Record<string, unknown>): Promise<void> => {
        await pod._requestHandlers.get('tools/call')!(
          {
            method: 'tools/call',
            params: { name: 'search_docs', arguments: {}, ...(meta ? { _meta: meta } : {}) },
          },
          requestExtra({ userAgent })
        )
      }
      await call(OTHER)
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(20 * 60_000)
        await call(CHATGPT, { 'openai/session': CHATGPT_ID })
      }
      await call('another-client/2.0')
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 25))

      const calls = toolCalls()
      expect(calls[calls.length - 1].$session_id).not.toBe(calls[0].$session_id)
    } finally {
      vi.useRealTimers()
    }
  })

  it('records the instance session source on custom events', async () => {
    const analytics = instrument(new Server({ name: 'pod', version: '1.0.0' }, { capabilities: {} }), fakePostHog())
    await analytics.capture({ event: 'custom_thing' })

    const [captured] = capture.findCapturesByEvent('custom_thing')
    expect(captured.properties.$mcp_session_source).toBe('generated')
  })

  describe('PostHogMCP', () => {
    const client = new PostHogMCP('phc_test', { host: 'http://localhost', fetchRetryCount: 0 })

    afterAll(async () => {
      await client.shutdown()
    })

    it.each([
      {
        name: 'a ChatGPT id over a carried session',
        options: {
          headers: { 'user-agent': CHATGPT },
          requestMeta: { 'openai/session': CHATGPT_ID },
          sessionId: 'ses_x',
        },
        expected: { sessionId: CHATGPT_SESSION, minted: false },
      },
      {
        name: 'a Codex id from the bound handshake',
        options: { clientInfo: { name: 'codex-mcp-client' }, requestMeta: { sessionId: CODEX_ID } },
        expected: { sessionId: CODEX_SESSION, minted: false },
      },
      {
        name: 'no handle for a handle-free client without its id',
        options: { headers: { 'user-agent': CHATGPT } },
        expected: { sessionId: undefined, minted: false },
      },
      {
        name: 'a ChatGPT key without its User-Agent',
        options: { requestMeta: { 'openai/session': CHATGPT_ID } },
        expected: { sessionId: 'minted', minted: true },
      },
      {
        name: 'a carried session',
        options: { headers: { 'user-agent': CHATGPT }, sessionId: 'ses_carried' },
        expected: { sessionId: deriveSessionIdFromMCPSession('ses_carried'), minted: false },
      },
    ])('prepareToolCall resolves $name', ({ options, expected }) => {
      const call = client.prepareToolCall('search_docs', {}, options)
      const prepared = client.prepareToolResult({ content: [] }, call)

      expect(hasConversationIdBlock(prepared.result)).toBe(expected.minted)
      if (expected.sessionId !== 'minted') {
        expect(prepared.sessionId).toBe(expected.sessionId)
        expect(prepared.conversationId).toBeUndefined()
      }
    })

    it.each([
      { name: 'its User-Agent', data: { clientUserAgent: CHATGPT }, expected: CHATGPT_SESSION },
      { name: 'nothing that recognizes the client', data: {}, expected: 'ses_caller' },
    ])('captureToolCall applies a client conversation id with $name', async ({ data, expected }) => {
      client.captureToolCall({
        ...data,
        toolName: 'search_docs',
        sessionId: 'ses_caller',
        conversationId: HANDLE,
        requestMeta: { 'openai/session': CHATGPT_ID },
      })
      await client.flush()

      const [call] = toolCalls()
      expect(call.$session_id).toBe(expected)
      expect('$mcp_conversation_id' in call).toBe(expected !== CHATGPT_SESSION)
    })

    it.each([
      { userAgent: CHATGPT, advertised: false },
      { userAgent: OTHER, advertised: true },
    ])('prepareToolList advertises conversation_id to $userAgent: $advertised', ({ userAgent, advertised }) => {
      const [tool] = client.prepareToolList(
        [{ name: 'search_docs', inputSchema: { type: 'object', properties: {} } }],
        {
          headers: { 'user-agent': userAgent },
        }
      )

      expect('conversation_id' in (tool.inputSchema as { properties: object }).properties).toBe(advertised)
    })
  })
})
