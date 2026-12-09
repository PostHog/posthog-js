/** @vitest-environment node */

import { spawn } from 'node:child_process'
import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { PostHog } from '@/entrypoints/index.node'

const packageRoot = fileURLToPath(new URL('../../', import.meta.url))

interface ChildResult {
  code: number | null
  stdout: string
  stderr: string
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function runChild(host: string, clients: number): Promise<ChildResult> {
  const script = `
    import { PostHog } from 'posthog-node'
    let beforeExits = 0
    process.on('beforeExit', () => beforeExits++)
    process.on('exit', () => console.log(JSON.stringify({ beforeExits, listeners: process.listenerCount('beforeExit') })))
    for (let i = 0; i < ${clients}; i++) {
      const posthog = new PostHog('phc_exit_flush_test', { host: '${host}', disableCompression: true, fetchRetryCount: 0 })
      posthog.capture({ distinctId: 'exit-user', event: 'exit-event-' + i })
    }
  `
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: packageRoot })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

describe('flush on natural exit', () => {
  let server: Server
  let host: string
  let status: number
  let requests: number
  const delivered: { event: string }[] = []

  beforeEach(async () => {
    vi.useRealTimers()
    status = 200
    requests = 0
    delivered.length = 0
    server = createServer(async (req, res) => {
      const body = await readBody(req)
      requests++
      if (status !== 200) {
        res.writeHead(status).end()
        return
      }
      delivered.push(...JSON.parse(body).batch)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"results":{}}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  it('sends what every client queued when a script ends without shutdown', async () => {
    const result = await runChild(host, 12)

    expect(result.code).toBe(0)
    expect(result.stderr).not.toContain('MaxListenersExceededWarning')
    expect(delivered.map((event) => event.event).sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `exit-event-${i}`).sort()
    )
    expect(JSON.parse(result.stdout)).toEqual({ beforeExits: 2, listeners: 1 })
  }, 15_000)

  it('exits after one attempt when the endpoint keeps failing', async () => {
    status = 500

    const result = await runChild(host, 1)

    expect(result.code).toBe(0)
    expect(requests).toBe(1)
    expect(JSON.parse(result.stdout)).toEqual({ beforeExits: 2, listeners: 1 })
  }, 15_000)
})

describe('beforeExit listener', () => {
  it('is shared by all clients and removed once they are shut down', async () => {
    const baseline = process.listenerCount('beforeExit')
    const clients = Array.from({ length: 12 }, () => new PostHog('phc_exit_flush_test', { fetch: vi.fn() }))

    expect(process.listenerCount('beforeExit')).toBe(baseline + 1)

    await Promise.all(clients.map((client) => client.shutdown()))

    expect(process.listenerCount('beforeExit')).toBe(baseline)
  })

  it('is not added for a disabled client', () => {
    const baseline = process.listenerCount('beforeExit')

    new PostHog('phc_exit_flush_test', { disabled: true })

    expect(process.listenerCount('beforeExit')).toBe(baseline)
  })
})
