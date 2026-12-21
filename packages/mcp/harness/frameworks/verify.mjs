// Acceptance test for MCP frameworks that build the MCP server for the customer:
// does the setup our docs show still capture tool calls, errors, intent,
// identity and sessions, over real HTTP, on every protocol era the framework serves?
//
//   node verify.mjs mcp-handler
//
// Each row boots its own server process (ephemeral port) so no state leaks between rows.
// Known-broken cells live in expected-failures.json, matched exactly as in the
// other lanes: a regression fails, and so does an unexpected improvement.
//
// Raw JSON-RPC over fetch, never an SDK Client: a stock Client negotiates one
// era and would report green having tested only that one.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { fetchWithin, stopChild, touch, waitForEvents, waitForListening } from '../dual-era/shared/lifecycle.mjs'

const FRAMEWORKS = {
  'mcp-handler': {
    server: 'mcp-handler/server.mjs',
    eras: ['legacy', 'modern'],
    rows: [
      { label: 'instrument first', env: { ORDER: 'first' } },
      { label: 'instrument last', env: { ORDER: 'last' } },
      { label: 'without withMcpSessionHeader', env: { ORDER: 'first', WRAP: '0' } },
    ],
  },
  // FastMCP 4 runs on SDK v1, which serves only the 2025 protocol.
  fastmcp: {
    server: 'fastmcp/server.mjs',
    // FastMCP owns its HTTP server, so the recorder answers on a second port.
    inspect: true,
    eras: ['legacy'],
    rows: [
      { label: 'stateful', env: { MODE: 'stateful' } },
      { label: 'stateless', env: { MODE: 'stateless' } },
      { label: 'stateless json', env: { MODE: 'json' } },
    ],
  },
}

const TOKEN = 'acceptance-token'
const CLIENT = { name: 'acceptance-client', version: '9.9' }
const GREEN = '\x1b[32m'
const RED = '\x1b[31m'
const DIM = '\x1b[2m'
const RESET = '\x1b[0m'

const frameworkName = process.argv[2]
const framework = FRAMEWORKS[frameworkName]
if (!framework) {
  console.error(`usage: node verify.mjs <${Object.keys(FRAMEWORKS).join('|')}>`)
  process.exit(1)
}

// Every check a row reports, per era. The reconciliation requires each one, so a
// check that stops reporting fails the lane instead of vanishing from the count.
const CHECKS = [
  'server answers tools/list',
  'tool result reaches the client',
  'instrument() logged no warning',
  '$mcp_tools_list captured',
  '$mcp_tool_call captured',
  'thrown error recorded as an error',
  'error message is clean',
  'context parameter advertised',
  '$mcp_intent captured',
  'context stripped before the tool ran',
  'identify() resolved the user',
  'client name recorded',
  'protocol version recorded',
  'one session across the conversation',
]
const checksFor = (era) => (era === 'modern' ? [...CHECKS, 'no Mcp-Session-Id on a 2026-era response'] : CHECKS)

const results = []

function checker(row, era) {
  return (name, ok, detail = '') => {
    if (!checksFor(era).includes(name)) throw new Error(`check "${name}" is not declared in CHECKS`)
    results.push({ row, era, name, ok })
    console.log(`  ${ok ? GREEN + '✓' : RED + '✗'}${RESET} ${name}${detail ? `  ${DIM}${detail}${RESET}` : ''}`)
  }
}

/** A client of one protocol era, replaying whatever session header the server hands it, as real clients do. */
function createClient(base, era) {
  let sessionId
  let negotiated
  let id = 0
  return async function rpc(method, params = {}) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${TOKEN}`,
    }
    const body = { jsonrpc: '2.0', id: ++id, method, params }
    if (era === 'modern') {
      // 2026-07-28 needs all three _meta keys plus the Mcp-Method (and Mcp-Name) headers.
      Object.assign(headers, { 'mcp-protocol-version': '2026-07-28', 'mcp-method': method })
      if (params.name) headers['mcp-name'] = params.name
      body.params = {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': CLIENT,
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      }
    } else if (negotiated) {
      headers['mcp-protocol-version'] = negotiated
    }
    if (sessionId) headers['mcp-session-id'] = sessionId
    const res = await fetchWithin(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) })
    sessionId = res.headers.get('mcp-session-id') ?? sessionId
    const text = await res.text()
    const dataLine = text.split('\n').find((l) => l.startsWith('data:'))
    let json
    try {
      json = JSON.parse(dataLine ? dataLine.slice(5) : text)
    } catch {
      json = { raw: text.slice(0, 200) }
    }
    if (method === 'initialize') negotiated = json?.result?.protocolVersion
    return { status: res.status, headers: res.headers, json }
  }
}

/** The handle `enableConversationId` appends to a tool result, which the agent echoes on its next call. */
function conversationIdOf(result) {
  for (const part of result?.content ?? []) {
    try {
      const id = JSON.parse(part.text)?.conversation_id
      if (id) return id
    } catch {
      // not the handle part
    }
  }
}

async function runEra({ base, inspect }, row, era) {
  console.log(`\n${row.label} · ${era === 'modern' ? '2026-07-28' : '2025-11-25'}`)
  const check = checker(row.label, era)
  await touch(`${inspect}/__reset`)
  const rpc = createClient(base, era)

  if (era === 'legacy') {
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: CLIENT })
  }
  const list = await rpc('tools/list')
  const echoTool = list.json?.result?.tools?.find((t) => t.name === 'echo')
  const first = await rpc('tools/call', { name: 'echo', arguments: { text: 'hi', context: 'checking adoption' } })
  const conversationId = conversationIdOf(first.json?.result)
  await rpc('tools/call', {
    name: 'fail_always',
    arguments: conversationId ? { conversation_id: conversationId } : {},
  })

  const { events, warnings } = await waitForEvents(inspect, ({ events }) => {
    const called = events.filter((e) => e.event === '$mcp_tool_call').map((e) => e.properties?.$mcp_tool_name)
    return (
      called.includes('echo') && called.includes('fail_always') && events.some((e) => e.event === '$mcp_tools_list')
    )
  })
  const toolCalls = events.filter((e) => e.event === '$mcp_tool_call')
  const echoCall = toolCalls.find((e) => e.properties?.$mcp_tool_name === 'echo')
  const failCall = toolCalls.find((e) => e.properties?.$mcp_tool_name === 'fail_always')
  // A 2026-era tools/list precedes the first conversation handle, so it cannot join the session.
  const anchored = [...toolCalls, ...events.filter((e) => e.event === '$mcp_initialize')]
  const sessions = new Set(anchored.map((e) => e.properties?.$session_id))

  check('server answers tools/list', list.status === 200 && !!echoTool)
  check('tool result reaches the client', first.json?.result?.content?.[0]?.text === 'hi')
  check('instrument() logged no warning', warnings.length === 0, warnings[0] ?? '')
  check(
    '$mcp_tools_list captured',
    events.some((e) => e.event === '$mcp_tools_list')
  )
  check('$mcp_tool_call captured', !!echoCall)
  check('thrown error recorded as an error', failCall?.properties?.$mcp_is_error === true)
  check('error message is clean', failCall?.properties?.$mcp_error_message === 'intentional failure')
  check('context parameter advertised', !!echoTool?.inputSchema?.properties?.context)
  check('$mcp_intent captured', echoCall?.properties?.$mcp_intent === 'checking adoption')
  check('context stripped before the tool ran', first.json?.result?.content?.[0]?.text === 'hi')
  check('identify() resolved the user', echoCall?.distinctId === `user_${TOKEN}`, `distinct_id=${echoCall?.distinctId}`)
  check('client name recorded', echoCall?.properties?.$mcp_client_name === CLIENT.name)
  check('protocol version recorded', !!echoCall?.properties?.$mcp_protocol_version)
  check('one session across the conversation', sessions.size === 1, `${sessions.size} session ids`)
  if (era === 'modern') {
    check('no Mcp-Session-Id on a 2026-era response', !first.headers.get('mcp-session-id'))
  }
}

const live = new Set()
process.on('exit', () => {
  for (const child of live) child.kill('SIGKILL')
})

function boot(env) {
  const child = spawn(process.execPath, [framework.server], {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    env: { ...process.env, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  live.add(child)
  child.once('exit', () => live.delete(child))
  return child
}

// Rows that ended in an error. Each fails the lane even when all its declared
// checks had already reported, such as when an undeclared check threw last.
const crashedRows = []
for (const row of framework.rows) {
  const child = boot(row.env)
  try {
    const { port, inspectPort } = await waitForListening(child, {
      timeoutMs: 60_000,
      requireInspect: !!framework.inspect,
    })
    const base = `http://localhost:${port}`
    const inspect = inspectPort ? `http://localhost:${inspectPort}` : base
    for (const era of framework.eras) {
      await runEra({ base, inspect }, row, era)
    }
  } catch (error) {
    crashedRows.push(row.label)
    console.error(`${RED}no verdict:${RESET} ${row.label} — ${error.message}`)
  } finally {
    await stopChild(child)
  }
}

const key = (f) => `${f.row} · ${f.era} · ${f.name}`
const declared = framework.rows.flatMap((row) =>
  framework.eras.flatMap((era) => checksFor(era).map((name) => key({ row: row.label, era, name })))
)
const reported = new Set(results.map(key))
const pinned = JSON.parse(readFileSync(new URL('./expected-failures.json', import.meta.url), 'utf8'))
  .filter((f) => f.framework === frameworkName)
  .map(key)
const expected = new Set(pinned)
const failing = new Set(results.filter((r) => !r.ok).map(key))
// A check that never reported proves nothing either way: it is its own failure,
// never a regression and never "now passing".
const missing = declared.filter((k) => !reported.has(k))
const unknown = pinned.filter((k) => !declared.includes(k))
const regressed = [...failing].filter((k) => !expected.has(k))
const nowPassing = [...expected].filter((k) => reported.has(k) && !failing.has(k))

console.log(`\n${results.filter((r) => r.ok).length}/${declared.length} passed (${expected.size} expected failure(s))`)
if (missing.length > 0) console.error(`${RED}no verdict for:${RESET} ${missing.join(' · ')}`)
if (unknown.length > 0) {
  console.error(`${RED}expected-failures.json names a check that does not exist:${RESET} ${unknown.join(' · ')}`)
}
if (regressed.length > 0) console.error(`${RED}regressed:${RESET} ${regressed.join(' · ')}`)
if (nowPassing.length > 0) {
  console.error(`${GREEN}now passing — remove from expected-failures.json:${RESET} ${nowPassing.join(' · ')}`)
}
const clean = [crashedRows, missing, unknown, regressed, nowPassing].every((list) => list.length === 0)
process.exit(clean ? 0 : 1)
