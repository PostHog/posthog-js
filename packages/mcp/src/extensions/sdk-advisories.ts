import { hasToolRegistry } from './detect'
import { type LoggerFn, warn } from './logger'

const PATCHED_MCP_SDK_VERSIONS = 'sdk >= 1.32.0 (v1) or server >= 2.3.0 (v2) from @modelcontextprotocol'

const ADVISORIES = ['GHSA-46jr-4wx8-v453', 'GHSA-jm63-cq47-j5jp', 'GHSA-rvq5-wwqv-78pq', 'GHSA-22jm-h49p-29qw']

// The SDK exports no version, so this keys off a field that `McpServer` assigns in
// its constructor from the first patched releases onward (sdk 1.32.0, server 2.3.0).
// A low-level `Server` has no such marker, so only high-level servers are checked.
function predatesSecurityFixes(server: unknown): boolean {
  return hasToolRegistry(server) && !('_maxToolInputElements' in (server as object))
}

// Once per process: a stateless host builds and instruments a new server per request.
let warned = false

export function warnIfVulnerableMcpSdk(server: unknown, logger: LoggerFn | undefined): void {
  if (warned || !predatesSecurityFixes(server)) {
    return
  }
  warned = true
  const message =
    `Warning: this MCP server runs an MCP SDK release with known security advisories (${ADVISORIES.join(', ')}). ` +
    `Upgrade to ${PATCHED_MCP_SDK_VERSIONS}. PostHog analytics keeps working on the current version.`
  if (logger) {
    logger(message)
  } else {
    warn(message)
  }
}

/** @internal Test-only. */
export function resetVulnerableMcpSdkWarning(): void {
  warned = false
}
