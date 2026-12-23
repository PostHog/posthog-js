// `$mcp_task_created` and task-handle suppression on real HTTP servers of both majors.
//
//   node probe-tasks.mjs [--major v1|v2]
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { Server as V2Server, createMcpHandler } from '@modelcontextprotocol/server'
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

const MODERN = '2026-07-28'

async function listen(handle) {
  const http = createServer(handle)
  await new Promise((resolve) => http.listen(0, resolve))
  return { http, port: http.address().port }
}

async function probeV2() {
  console.log('\nv2 · low-level · streamable HTTP · 2026-07-28 task handle')
  const recorder = createRecorder('probe:tasks:v2:http')
  const taskHandle = {
    resultType: 'task',
    taskId: 'proj-42:secret-task-1',
    status: 'working',
    pollIntervalMs: 5000,
  }
  const handler = createMcpHandler(
    () => {
      const server = new V2Server({ name: 'probe-v2', version: '1.0.0' }, { capabilities: { tools: {} } })
      server.setRequestHandler('tools/call', async () => taskHandle)
      instrument(server, recorder.client, { logger: recorder.logger })
      return server
    },
    { responseMode: 'json' }
  )
  const { http, port } = await listen(toNodeHandler(handler))
  try {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN,
        'mcp-method': 'tools/call',
        'mcp-name': 'export_report',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'export_report',
          arguments: { format: 'csv', context: 'export monthly revenue' },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN,
            'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.0' },
            'io.modelcontextprotocol/clientCapabilities': {
              extensions: { 'io.modelcontextprotocol/tasks': {} },
            },
          },
        },
      }),
    })
    const body = await res.json()
    await sleep(80)

    const toolCalls = recorder.events.filter((e) => e.event === '$mcp_tool_call')
    const created = recorder.events.filter((e) => e.event === '$mcp_task_created')
    const props = created[0]?.properties ?? {}

    check('v2 · HTTP response keeps resultType: "task"', body?.result?.resultType === 'task')
    check('v2 · HTTP response keeps taskId unchanged', body?.result?.taskId === 'proj-42:secret-task-1')
    check('v2 · emits zero $mcp_tool_call events', toolCalls.length === 0, `got ${toolCalls.length}`)
    check('v2 · emits exactly one $mcp_task_created event', created.length === 1, `got ${created.length}`)
    check(
      'v2 · sets $mcp_tool_name without $mcp_resource_name',
      props.$mcp_tool_name === 'export_report' && props.$mcp_resource_name === undefined
    )
    check('v2 · drops undelivered $mcp_conversation_id', props.$mcp_conversation_id === undefined)
    check(
      'v2 · captures $mcp_client_capabilities with tasks extension',
      Array.isArray(props.$mcp_client_capabilities) &&
        props.$mcp_client_capabilities.includes('extensions.io.modelcontextprotocol/tasks')
    )
    check('v2 · never leaks taskId into any event', !JSON.stringify(recorder.events).includes('proj-42:secret-task-1'))
  } finally {
    await new Promise((resolve) => http.close(resolve))
  }
}

async function probeV1() {
  console.log('\nv1 · low-level · streamable HTTP · 2025-11-25 CreateTaskResult')
  const recorder = createRecorder('probe:tasks:v1:http')
  const legacyTask = { task: { taskId: 'proj-42:legacy-task-1', status: 'working' } }

  const { http, port } = await listen(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const server = new V1Server({ name: 'probe-v1', version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(CallToolRequestSchema, async () => legacyTask)
    instrument(server, recorder.client, { logger: recorder.logger })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    await transport.handleRequest(req, res, JSON.parse(Buffer.concat(chunks).toString('utf8')))
    await server.close()
  })
  try {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'export_report', arguments: { format: 'csv' } },
      }),
    })
    const body = await res.json()
    await sleep(80)

    const toolCalls = recorder.events.filter((e) => e.event === '$mcp_tool_call')
    const created = recorder.events.filter((e) => e.event === '$mcp_task_created')

    check('v1 · HTTP response keeps CreateTaskResult taskId', body?.result?.task?.taskId === 'proj-42:legacy-task-1')
    check('v1 · HTTP response has no injected conversation_id content', (body?.result?.content ?? []).length === 0)
    check('v1 · emits zero $mcp_tool_call events', toolCalls.length === 0, `got ${toolCalls.length}`)
    check('v1 · emits exactly one $mcp_task_created event', created.length === 1, `got ${created.length}`)
    check('v1 · never leaks taskId into any event', !JSON.stringify(recorder.events).includes('proj-42:legacy-task-1'))
  } finally {
    await new Promise((resolve) => http.close(resolve))
  }
}

const majorIdx = process.argv.indexOf('--major')
const major = majorIdx >= 0 ? process.argv[majorIdx + 1] : 'both'
if (major === 'v1' || major === 'both') await probeV1()
if (major === 'v2' || major === 'both') await probeV2()

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
