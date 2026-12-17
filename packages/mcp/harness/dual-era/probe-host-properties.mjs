// Host properties on real servers of both majors, over real HTTP.
//
// The four scenarios of the spec's "Host properties" requirement
// (sdk-specs acceptance/public/mcp-analytics.feature), plus the same owned-key
// rule for `eventProperties` and an id the credential passes must keep:
//   1. result properties record a fact about the result with response capture off
//   2. result properties win over event properties
//   3. host properties do not replace properties the SDK owns
//   4. a failing result properties callback drops only its properties
//
//   node probe-host-properties.mjs [--major v1|v2]
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { McpServer as V2McpServer, createMcpHandler } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { instrument } from '@posthog/mcp'
import { createRecorder } from './shared/posthog.mjs'

const GREEN = '\x1b[32m'
const RED = '\x1b[31m'
const RESET = '\x1b[0m'
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`  ${ok ? GREEN + '✓' : RED + '✗'}${RESET} ${name}${detail ? `  ${detail}` : ''}`)
}
const show = (value) => (value === undefined ? 'absent' : JSON.stringify(value))

const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'
const CLERK_ID = 'user_2NNEqL2nrIRdJ194ndJqAHwEfxC'

const TOOLS = {
  search_slots: async () => ({
    content: [{ type: 'text', text: 'none' }],
    structuredContent: { status: 'no_results', slots: [] },
  }),
  search_docs: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
  get_record: async () => ({ content: [{ type: 'text', text: 'record not found' }], isError: true }),
}

function register(server) {
  for (const [name, handler] of Object.entries(TOOLS)) {
    server.registerTool(name, { description: name }, handler)
  }
  return server
}

/** A server per request, as a stateless deployment runs it. */
async function serve(major, options, recorder) {
  const build = (Server, name) => {
    const server = register(new Server({ name, version: '1.0.0' }))
    instrument(server, recorder.client, { logger: recorder.logger, enableConversationId: false, ...options })
    return server
  }
  let handle
  if (major === 'v1') {
    handle = async (req, res) => {
      const chunks = []
      for await (const c of req) chunks.push(c)
      const server = build(V1McpServer, 'probe-host-v1')
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => transport.close?.())
      await server.connect(transport)
      await transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString('utf8')))
    }
  } else {
    const handler = createMcpHandler(() => build(V2McpServer, 'probe-host-v2'), {
      responseMode: 'json',
      onerror: (e) => recorder.logger(`handler error: ${e}`),
    })
    handle = toNodeHandler(handler)
  }
  const http = createServer((req, res) => handle(req, res))
  await new Promise((resolve) => http.listen(0, resolve))
  return http
}

async function callTool(major, port, name, args) {
  const version = major === 'v1' ? LEGACY : MODERN
  const params = { name, arguments: args }
  if (major === 'v2') {
    params._meta = {
      'io.modelcontextprotocol/protocolVersion': MODERN,
      'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1.0.0' },
      'io.modelcontextprotocol/clientCapabilities': {},
    }
  }
  const res = await fetch(`http://localhost:${port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      ...(major === 'v2' && { 'mcp-method': 'tools/call', 'mcp-name': name }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
  })
  return { status: res.status, text: await res.text() }
}

/** One scenario: a fresh server with `options`, one call, then the recorded events. */
async function scenario(major, label, options, tool, args = {}) {
  console.log(`\n${major} · ${label}`)
  const recorder = createRecorder(`probe:host:${major}`)
  const http = await serve(major, options, recorder)
  try {
    const response = await callTool(major, http.address().port, tool, args)
    await sleep(200)
    const of = (name) => recorder.events.filter((e) => e.event === name)
    return { response, toolCalls: of('$mcp_tool_call'), exceptions: of('$exception'), recorder }
  } finally {
    http.close()
    await sleep(100)
  }
}

async function probe(major) {
  {
    const { toolCalls } = await scenario(
      major,
      'result properties with response capture off',
      {
        captureResponses: false,
        resultProperties: ({ result }) => ({ search_status: result.structuredContent?.status }),
      },
      'search_slots'
    )
    const props = toolCalls[0]?.properties ?? {}
    check(
      `${major} · 1 · search_status is "no_results"`,
      props.search_status === 'no_results',
      show(props.search_status)
    )
    check(`${major} · 1 · $mcp_response is not sent`, props.$mcp_response === undefined)
  }
  {
    const { toolCalls } = await scenario(
      major,
      'result properties win over event properties',
      {
        eventProperties: () => ({ plan: 'free', tier: 'pro' }),
        resultProperties: () => ({ plan: 'team' }),
      },
      'search_docs',
      { query: 'flags' }
    )
    const props = toolCalls[0]?.properties ?? {}
    check(`${major} · 2 · plan is "team"`, props.plan === 'team', show(props.plan))
    check(`${major} · 2 · tier is "pro"`, props.tier === 'pro', show(props.tier))
  }
  {
    const { toolCalls, exceptions } = await scenario(
      major,
      'host properties do not replace properties the SDK owns',
      { resultProperties: () => ({ $mcp_is_error: false, $session_id: 'host', plan: 'pro' }) },
      'get_record',
      { id: 'rec_1' }
    )
    const props = toolCalls[0]?.properties ?? {}
    check(`${major} · 3 · $mcp_is_error stays true`, props.$mcp_is_error === true, show(props.$mcp_is_error))
    check(`${major} · 3 · $session_id is not "host"`, props.$session_id !== 'host', show(props.$session_id))
    check(`${major} · 3 · plan is "pro"`, props.plan === 'pro', show(props.plan))
    const exceptionPlan = exceptions[0]?.properties?.plan
    check(`${major} · 3 · the $exception's plan is "pro"`, exceptionPlan === 'pro', show(exceptionPlan))
  }
  {
    const { response, toolCalls } = await scenario(
      major,
      'a failing result properties callback drops only its properties',
      {
        eventProperties: () => ({ tenant: 'acme' }),
        resultProperties: () => {
          throw new Error('host callback failed')
        },
      },
      'search_docs',
      { query: 'flags' }
    )
    check(`${major} · 4 · the client receives "ok"`, response.status === 200 && response.text.includes('"ok"'))
    check(`${major} · 4 · exactly one $mcp_tool_call`, toolCalls.length === 1, `${toolCalls.length}`)
    check(`${major} · 4 · the event properties survive`, toolCalls[0]?.properties?.tenant === 'acme')
  }
  {
    const { toolCalls } = await scenario(
      major,
      'event properties: owned keys ignored, ids kept',
      { eventProperties: () => ({ $session_id: 'host', $set: { plan: 'host' }, user_id: CLERK_ID }) },
      'search_docs',
      { query: 'flags' }
    )
    const props = toolCalls[0]?.properties ?? {}
    check(`${major} · 5 · $session_id is not "host"`, props.$session_id !== 'host', show(props.$session_id))
    check(`${major} · 5 · $set is not the host's`, props.$set?.plan !== 'host', show(props.$set))
    check(`${major} · 5 · a Clerk user id is kept`, props.user_id === CLERK_ID, show(props.user_id))
  }
}

const majorIndex = process.argv.indexOf('--major')
const majors = majorIndex === -1 ? ['v1', 'v2'] : [process.argv[majorIndex + 1]]
for (const major of majors) {
  await probe(major)
}

const passed = results.filter((r) => r.ok).length
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
