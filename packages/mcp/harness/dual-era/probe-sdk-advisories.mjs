// Probe: the built package warns about an MCP SDK release with known security
// advisories, keyed off a field the SDK's `McpServer` constructor sets. A rename
// of that field in a later SDK release would make every patched server warn, so
// this runs against the real releases on both sides of the fix.
//
//   node probe-sdk-advisories.mjs
import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { McpServer as V2_0McpServer } from 'mcp-server-v2-0'
import { McpServer as V1_31McpServer } from 'mcp-sdk-v1-31/server/mcp.js'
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

function advisoryWarnings(server) {
  const logs = []
  instrument(server, createRecorder('advisories').client, { logger: (message) => logs.push(message) })
  return logs.filter((message) => message.includes('known security advisories')).length
}

const info = { name: 'probe', version: '1.0.0' }

console.log('MCP SDK security advisory warning')
check('@modelcontextprotocol/sdk 1.31.0 warns', advisoryWarnings(new V1_31McpServer(info)) === 1)
check('@modelcontextprotocol/server 2.0.0 warns', advisoryWarnings(new V2_0McpServer(info)) === 1)
check('installed @modelcontextprotocol/server does not warn', advisoryWarnings(new V2McpServer(info)) === 0)
check('installed @modelcontextprotocol/sdk does not warn', advisoryWarnings(new V1McpServer(info)) === 0)

const failed = results.filter((r) => !r.ok).length
console.log(
  failed === 0 ? `${GREEN}all ${results.length} checks passed${RESET}` : `${RED}${failed} check(s) failed${RESET}`
)
process.exit(failed === 0 ? 0 : 1)
