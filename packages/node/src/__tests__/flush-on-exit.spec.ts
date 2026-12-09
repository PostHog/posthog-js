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
  elapsedMs: number
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function runChild(host: string, body: string): Promise<ChildResult> {
  const script = `
    import { PostHog } from 'posthog-node'
    const options = { host: '${host}', disableCompression: true, fetchRetryCount: 0 }
    let beforeExits = 0
    process.on('beforeExit', () => beforeExits++)
    process.on('exit', () => console.log(JSON.stringify({ beforeExits, listeners: process.listenerCount('beforeExit') })))
    ${body}
  `
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { cwd: packageRoot })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr, elapsedMs: Date.now() - startedAt }))
  })
}

describe('flush on natural exit', () => {
  let server: Server
  let host: string
  let respond: 'ok' | 'error' | 'never'
  let eventRequests: number
  const delivered: { event: string }[] = []
  const logBodies: string[] = []

  beforeEach(async () => {
    vi.useRealTimers()
    respond = 'ok'
    eventRequests = 0
    delivered.length = 0
    logBodies.length = 0
    server = createServer(async (req, res) => {
      const body = await readBody(req)
      if (respond === 'never') {
        return
      }
      if (req.url?.startsWith('/flags')) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            flags: { beta: { key: 'beta', enabled: true, variant: null, failed: false, metadata: { id: 1 } } },
            errorsWhileComputingFlags: false,
          })
        )
        return
      }
      if (req.url?.startsWith('/i/v1/logs') && respond === 'ok') {
        logBodies.push(body)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
        return
      }
      eventRequests++
      if (respond === 'error') {
        res.writeHead(500).end()
        return
      }
      delivered.push(...JSON.parse(body).batch)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"results":{}}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })

  it('sends what every client queued when a script ends without shutdown', async () => {
    const result = await runChild(
      host,
      `for (let i = 0; i < 12; i++) {
        new PostHog('phc_exit_flush_test', options).capture({ distinctId: 'exit-user', event: 'exit-event-' + i })
      }`
    )

    expect(result.code).toBe(0)
    expect(result.stderr).not.toContain('MaxListenersExceededWarning')
    expect(delivered.map((event) => event.event).sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `exit-event-${i}`).sort()
    )
    expect(JSON.parse(result.stdout).beforeExits).toBe(2)
  }, 15_000)

  it('keeps the client working after beforeExit, and sends what it captures at the next exit', async () => {
    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.capture({ distinctId: 'exit-user', event: 'first' })
      process.once('beforeExit', () => setTimeout(async () => {
        console.error('flag=' + (await posthog.isFeatureEnabled('beta', 'exit-user')))
        posthog.capture({ distinctId: 'exit-user', event: 'second' })
      }, 50))`
    )

    expect(result.code).toBe(0)
    expect(result.stderr).toContain('flag=true')
    expect(delivered.map((event) => event.event)).toEqual(expect.arrayContaining(['first', 'second']))
    expect(eventRequests).toBe(2)
  }, 15_000)

  it('sends logs captured while a successful exit flush was in flight', async () => {
    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.captureLog({ body: 'first-log' })
      process.once('beforeExit', () => setImmediate(() => posthog.captureLog({ body: 'second-log' })))`
    )

    expect(result.code).toBe(0)
    expect(logBodies.join()).toContain('first-log')
    expect(logBodies.join()).toContain('second-log')
  }, 15_000)

  it('stops after one attempt when the endpoint keeps failing', async () => {
    respond = 'error'

    const result = await runChild(
      host,
      `new PostHog('phc_exit_flush_test', options).capture({ distinctId: 'exit-user', event: 'exit-event' })`
    )

    expect(result.code).toBe(0)
    expect(eventRequests).toBe(1)
    expect(JSON.parse(result.stdout).beforeExits).toBe(2)
  }, 15_000)

  it.each([
    ['the exit flush', ''],
    ['shutdown()', 'await posthog.shutdown()'],
  ])(
    'stops %s when an error handler captures each failure',
    async (_drain, end) => {
      respond = 'error'

      const result = await runChild(
        host,
        `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.on('error', () => posthog.capture({ distinctId: 'exit-user', event: 'failure' }))
      posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })
      ${end}`
      )

      expect(result.code).toBe(0)
      expect(eventRequests).toBeLessThanOrEqual(3)
    },
    15_000
  )

  it.each([
    ['events, logs and metrics', `posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })`],
    ['only logs and metrics', ''],
    ['spans, logs and metrics', `posthog.startSpan('exit-span').end()`],
  ])(
    'cancels sends at the deadline when the endpoint never answers, with %s queued',
    async (_queued, capture) => {
      respond = 'never'

      const result = await runChild(
        host,
        `const posthog = new PostHog('phc_exit_flush_test', { ...options, fetchRetryCount: 3, traces: {} })
      ${capture}
      posthog.captureLog({ body: 'exit-log' })
      posthog.metrics.count('exit-metric')`
      )

      expect(result.code).toBe(0)
      expect(result.elapsedMs).toBeGreaterThanOrEqual(4000)
      expect(result.elapsedMs).toBeLessThan(5500)
      expect(JSON.parse(result.stdout)).toEqual({ beforeExits: 2, listeners: 2 })
    },
    20_000
  )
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
