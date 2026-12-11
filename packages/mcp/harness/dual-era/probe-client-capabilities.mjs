// `$mcp_client_capabilities` on real servers of both majors.
//
// A request declares its capabilities in `_meta` under
// `io.modelcontextprotocol/clientCapabilities`; every event of that request
// records them as sorted tokens, and no other request's event does. MCP SDK v2
// lifts the reserved key onto `ctx.mcpReq.envelope` before the handler runs, so
// the v2 half proves the envelope is read. MCP SDK v1 keeps it in `_meta` over
// stdio-like transports and rejects a 2026-07-28 request over HTTP before any
// handler, so the v1 half proves the `_meta` read and that the rejection leaves
// no property and a working server.
//
//   node probe-client-capabilities.mjs [--major v1|v2]
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { McpServer as V2McpServer, Server as V2Server, createMcpHandler } from '@modelcontextprotocol/server'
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

const KEY = 'io.modelcontextprotocol/clientCapabilities'
const PROPERTY = '$mcp_client_capabilities'
const MODERN = '2026-07-28'
const LEGACY = '2025-11-25'
// The spec's example, and the array every SDK sends for it.
const DECLARED = {
  sampling: { tools: {} },
  elicitation: { form: {}, url: {} },
  extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } },
  roots: { listChanged: true },
}
const TOKENS = [
  'elicitation',
  'elicitation.form',
  'elicitation.url',
  'extensions',
  'extensions.io.modelcontextprotocol/ui',
  'roots',
  'sampling',
  'sampling.tools',
]
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const show = (value) => (value === undefined ? 'absent' : JSON.stringify(value))

const ok = async () => ({ content: [{ type: 'text', text: 'ok' }] })
const boom = async () => {
  throw new Error('boom')
}

async function listen(handle) {
  const http = createServer(handle)
  await new Promise((resolve) => http.listen(0, resolve))
  return { http, port: http.address().port }
}

// ── v1 ──────────────────────────────────────────────────────────────────────
function v1Servers(recorder) {
  const high = new V1McpServer({ name: 'probe-v1', version: '1.0.0' })
  high.registerTool('search_docs', { description: 'Search the docs' }, ok)
  const low = new V1Server({ name: 'probe-v1', version: '1.0.0' }, { capabilities: { tools: {} } })
  low.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name: 'search_docs', inputSchema: { type: 'object' } }],
  }))
  low.setRequestHandler(CallToolRequestSchema, ok)
  for (const server of [high, low]) instrument(server, recorder.client, { logger: recorder.logger })
  return { high, low }
}

async function probeV1() {
  for (const level of ['high', 'low']) {
    console.log(`\nv1 · ${level}-level · in-memory`)
    const recorder = createRecorder(`probe:caps:v1:${level}`)
    const server = v1Servers(recorder)[level]
    const client = new Client({ name: 'probe', version: '1.0.0' }, { capabilities: { sampling: {} } })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)])
    await client.listTools({ _meta: { [KEY]: {} } })
    await client.callTool({ name: 'search_docs', arguments: {}, _meta: { [KEY]: DECLARED } })
    await client.callTool({ name: 'search_docs', arguments: {} })
    await client.close()
    await sleep(50)

    const calls = recorder.events.filter((e) => e.event === '$mcp_tool_call')
    const initialize = recorder.events.find((e) => e.event === '$mcp_initialize')
    const listing = recorder.events.find((e) => e.event === '$mcp_tools_list')
    check(
      `v1 ${level} · the call that declares them records the tokens`,
      same(calls[0]?.properties?.[PROPERTY], TOKENS)
    )
    check(
      `v1 ${level} · the next call, which declares none, records none`,
      calls[1]?.properties?.[PROPERTY] === undefined
    )
    check(`v1 ${level} · an empty declaration is []`, same(listing?.properties?.[PROPERTY], []))
    check(
      `v1 ${level} · initialize's params.capabilities is not read`,
      initialize !== undefined && initialize.properties?.[PROPERTY] === undefined
    )
  }

  console.log('\nv1 · low-level · streamable HTTP · a 2026-07-28 request')
  const recorder = createRecorder('probe:caps:v1:http')
  const { http, port } = await listen(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const server = v1Servers(recorder).low
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => transport.close?.())
    await server.connect(transport)
    await transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString('utf8')))
  })
  try {
    const response = await fetch(`http://localhost:${port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_docs', arguments: {}, _meta: { [KEY]: DECLARED } },
      }),
    })
    await sleep(50)
    const carrying = recorder.events.filter((e) => e.properties?.[PROPERTY] !== undefined)
    check(
      'v1 http · the SDK rejects the request before any handler',
      response.status >= 400,
      `status=${response.status}`
    )
    check('v1 http · no event carries the property', carrying.length === 0, `${recorder.events.length} events`)
    check('v1 http · no SDK warning', recorder.warnings.length === 0, recorder.warnings.join(' | '))
  } finally {
    http.close()
  }
}

// ── v2 ──────────────────────────────────────────────────────────────────────
function v2Build(recorder, level, options = {}) {
  return () => {
    let server
    if (level === 'high') {
      server = new V2McpServer({ name: 'probe-v2', version: '1.0.0' })
      server.registerTool('search_docs', { description: 'Search the docs' }, ok)
      server.registerTool('explode', { description: 'Always fails' }, boom)
    } else {
      server = new V2Server({ name: 'probe-v2', version: '1.0.0' }, { capabilities: { tools: {} } })
      server.setRequestHandler('tools/list', async () => ({
        tools: [{ name: 'search_docs', inputSchema: { type: 'object' } }],
      }))
      server.setRequestHandler('tools/call', async (request) => (request.params.name === 'explode' ? boom() : ok()))
    }
    instrument(server, recorder.client, { logger: recorder.logger, ...options })
    return server
  }
}

async function postV2(port, id, method, params, { era = MODERN, capabilities } = {}) {
  const modern = era === MODERN
  const meta = modern
    ? {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1.0.0' },
        [KEY]: capabilities ?? {},
      }
    : capabilities !== undefined
      ? { [KEY]: capabilities }
      : undefined
  const res = await fetch(`http://localhost:${port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': era,
      ...(modern ? { 'mcp-method': method } : {}),
      ...(modern && params.name ? { 'mcp-name': params.name } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params: { ...params, ...(meta && { _meta: meta }) } }),
  })
  return res.status
}

async function probeV2() {
  for (const level of ['high', 'low']) {
    console.log(`\nv2 · ${level}-level · streamable HTTP, a server per request`)
    const recorder = createRecorder(`probe:caps:v2:${level}`)
    const node = toNodeHandler(
      createMcpHandler(v2Build(recorder, level, { captureParameters: false }), { responseMode: 'json' })
    )
    const { http, port } = await listen((req, res) => node(req, res))
    try {
      const statuses = await Promise.all([
        postV2(port, 1, 'tools/call', { name: 'search_docs', arguments: { n: 1 } }, { capabilities: DECLARED }),
        postV2(port, 2, 'tools/call', { name: 'search_docs', arguments: { n: 2 } }, { era: LEGACY }),
        postV2(port, 3, 'tools/list', {}, { capabilities: {} }),
        postV2(port, 4, 'tools/call', { name: 'explode', arguments: {} }, { capabilities: { sampling: {} } }),
        postV2(
          port,
          5,
          'initialize',
          {
            protocolVersion: LEGACY,
            capabilities: { roots: {} },
            clientInfo: { name: 'legacy', version: '1' },
          },
          { era: LEGACY, capabilities: { elicitation: {} } }
        ),
      ])
      await sleep(100)
      check(
        `v2 ${level} · every request answered 200`,
        statuses.every((s) => s === 200),
        JSON.stringify(statuses)
      )

      const calls = recorder.events.filter((e) => e.event === '$mcp_tool_call')
      const byTool = (name) => calls.filter((e) => e.properties?.$mcp_tool_name === name)
      const [declared, undeclared] = [byTool('search_docs'), byTool('explode')]
      const modern = declared.find((e) => e.properties?.[PROPERTY] !== undefined)
      check(
        `v2 ${level} · a 2026-07-28 call records the tokens`,
        same(modern?.properties?.[PROPERTY], TOKENS),
        show(modern?.properties?.[PROPERTY])
      )
      check(
        `v2 ${level} · the concurrent legacy call, which declares none, records none`,
        declared.length === 2 && declared.filter((e) => e.properties?.[PROPERTY] === undefined).length === 1
      )
      check(`v2 ${level} · parameter capture off does not remove it`, modern?.properties?.$mcp_parameters === undefined)
      const listing = recorder.events.find((e) => e.event === '$mcp_tools_list')
      check(`v2 ${level} · an empty declaration on tools/list is []`, same(listing?.properties?.[PROPERTY], []))
      check(`v2 ${level} · the failed call records them`, same(undeclared[0]?.properties?.[PROPERTY], ['sampling']))
      const exception = recorder.events.find((e) => e.event === '$exception')
      check(
        `v2 ${level} · its exception does not`,
        exception !== undefined && exception.properties?.[PROPERTY] === undefined
      )
      const initialize = recorder.events.find((e) => e.event === '$mcp_initialize')
      check(
        `v2 ${level} · initialize records its _meta, not params.capabilities`,
        same(initialize?.properties?.[PROPERTY], ['elicitation', 'elicitation.form']),
        show(initialize?.properties?.[PROPERTY])
      )
      check(`v2 ${level} · no SDK warning`, recorder.warnings.length === 0, recorder.warnings.join(' | '))
    } finally {
      http.close()
      await sleep(50)
    }
  }
}

const MAJOR = (() => {
  const i = process.argv.indexOf('--major')
  return i === -1 ? 'all' : process.argv[i + 1]
})()

if (MAJOR !== 'v2') await probeV1()
if (MAJOR !== 'v1') await probeV2()

const passed = results.filter((r) => r.ok).length
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
