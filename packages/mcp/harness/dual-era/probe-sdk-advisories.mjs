// Probe: the built package warns about an MCP SDK release with known security
// advisories, keyed off a field the SDK's `McpServer` constructor sets. A rename
// of that field in a later SDK release would make every patched server warn, so
// this runs against the real releases on both sides of the fix. The warning
// fires once per process, so each case runs in its own child process.
//
//   node probe-sdk-advisories.mjs
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const GREEN = '\x1b[32m'
const RED = '\x1b[31m'
const RESET = '\x1b[0m'

const SERVERS = {
  'sdk-1.31': ['mcp-sdk-v1-31/server/mcp.js', '@modelcontextprotocol/sdk 1.31.0 warns', 1],
  'server-2.0': ['mcp-server-v2-0', '@modelcontextprotocol/server 2.0.0 warns', 1],
  sdk: ['@modelcontextprotocol/sdk/server/mcp.js', 'installed @modelcontextprotocol/sdk does not warn', 0],
  server: ['@modelcontextprotocol/server', 'installed @modelcontextprotocol/server does not warn', 0],
}

const [caseName] = process.argv.slice(2)

if (caseName) {
  const { McpServer } = await import(SERVERS[caseName][0])
  const { instrument } = await import('@posthog/mcp')
  const { createRecorder } = await import('./shared/posthog.mjs')
  const logs = []
  const logger = (message) => logs.push(message)
  // Two servers, as a stateless host builds per request, must still warn at most once.
  for (let i = 0; i < 2; i++) {
    instrument(new McpServer({ name: 'probe', version: '1.0.0' }), createRecorder('advisories').client, { logger })
  }
  console.log(logs.filter((message) => message.includes('known security advisories')).length)
} else {
  console.log('MCP SDK security advisory warning')
  let failed = 0
  for (const [name, [, label, expected]] of Object.entries(SERVERS)) {
    const output = execFileSync(process.execPath, [fileURLToPath(import.meta.url), name], { encoding: 'utf8' })
    const count = Number(output.trim().split('\n').at(-1))
    const ok = count === expected
    failed += ok ? 0 : 1
    console.log(`  ${ok ? GREEN + '✓' : RED + '✗'}${RESET} ${label}  warnings=${count}`)
  }
  const total = Object.keys(SERVERS).length
  console.log(failed === 0 ? `${GREEN}all ${total} checks passed${RESET}` : `${RED}${failed} check(s) failed${RESET}`)
  process.exit(failed === 0 ? 0 : 1)
}
