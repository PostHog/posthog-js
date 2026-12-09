import { McpServer as V1McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js'
import { McpServer as V2McpServer } from '@modelcontextprotocol/server'
import { McpServer as V2_0McpServer } from 'mcp-server-v2-0'

import { instrument, setLogger } from '../index'
import { fakePostHog } from './test-utils'

const advisoryWarning = /known security advisories.*GHSA-46jr-4wx8-v453.*server >= 2\.3\.0/

function serverInfo() {
  return { name: 'advisory-test', version: '1.0.0' }
}

describe('vulnerable MCP SDK warning', () => {
  afterEach(() => {
    setLogger(undefined)
    vi.restoreAllMocks()
  })

  it('warns once but still instruments a server from a release before the security fixes', async () => {
    const server = new V2_0McpServer(serverInfo())
    const logs: string[] = []

    const handle = instrument(server, fakePostHog(), { logger: (message) => logs.push(message) })
    instrument(server, fakePostHog(), { logger: (message) => logs.push(message) })

    expect(logs.filter((message) => advisoryWarning.test(message))).toHaveLength(1)
    await expect(handle.capture({ event: 'still_works' })).resolves.toBeUndefined()
  })

  it.each([
    ['@modelcontextprotocol/sdk', () => new V1McpServer(serverInfo())],
    ['@modelcontextprotocol/server', () => new V2McpServer(serverInfo())],
  ])('does not warn for a patched %s release', (_name, createServer) => {
    const logs: string[] = []

    instrument(createServer(), fakePostHog(), { logger: (message) => logs.push(message) })

    expect(logs.filter((message) => advisoryWarning.test(message))).toHaveLength(0)
  })

  it('does not warn for a low-level server, which has no version marker', () => {
    const logs: string[] = []

    instrument(new V1Server(serverInfo(), { capabilities: {} }), fakePostHog(), {
      logger: (message) => logs.push(message),
    })

    expect(logs.filter((message) => advisoryWarning.test(message))).toHaveLength(0)
  })

  it('writes to stderr when no logger is configured', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    instrument(new V2_0McpServer(serverInfo()), fakePostHog())

    expect(consoleWarn).toHaveBeenCalledWith(expect.stringMatching(advisoryWarning))
  })
})
