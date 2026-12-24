/** @vitest-environment node */

import { spawn } from 'node:child_process'
import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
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

function runChild(host: string, body: string, nodeArgs: string[] = []): Promise<ChildResult> {
  const script = `
    import { PostHog } from 'posthog-node'
    const options = { host: '${host}', disableCompression: true, fetchRetryCount: 0 }
    let beforeExits = 0
    let firstBeforeExitAt
    process.on('beforeExit', () => {
      if (firstBeforeExitAt === undefined) firstBeforeExitAt = performance.now()
      beforeExits++
    })
    process.on('exit', () => {
      const exitFlushMs = firstBeforeExitAt === undefined ? 0 : performance.now() - firstBeforeExitAt
      console.log(JSON.stringify({ beforeExits, listeners: process.listenerCount('beforeExit'), exitFlushMs }))
    })
    ${body}
  `
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...nodeArgs, '--input-type=module', '-e', script], { cwd: packageRoot })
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
  let respond: 'ok' | 'error' | 'never' | 'drop-first' | 'slow' | 'throttle-logs'
  let eventRequests: number
  let logRequests: number
  const delivered: { event: string }[] = []
  const logBodies: string[] = []

  beforeEach(async () => {
    vi.useRealTimers()
    respond = 'ok'
    eventRequests = 0
    logRequests = 0
    delivered.length = 0
    logBodies.length = 0
    server = createServer(async (req, res) => {
      const body = await readBody(req)
      if (respond === 'never') {
        return
      }
      if (respond === 'slow') {
        await sleep(6000)
        if (req.socket.destroyed) {
          return
        }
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
      if (req.url?.startsWith('/i/v1/logs')) {
        logRequests++
        if (respond === 'throttle-logs') {
          res.writeHead(429, { 'Retry-After': '60' }).end()
          return
        }
        logBodies.push(body)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
        return
      }
      if (!req.url?.startsWith('/i/v1/analytics')) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
        return
      }
      eventRequests++
      if (respond === 'drop-first' && eventRequests === 1) {
        req.socket.destroy()
        return
      }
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

  it('sends what is captured after an exit flush that delivered nothing, once sending recovers', async () => {
    respond = 'drop-first'

    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', { ...options, flushInterval: 200 })
      posthog.capture({ distinctId: 'exit-user', event: 'first' })
      process.once('beforeExit', () => setTimeout(() => posthog.capture({ distinctId: 'exit-user', event: 'late' }), 1000))`
    )

    expect(result.code).toBe(0)
    expect(delivered.map((event) => event.event)).toEqual(['first', 'late'])
  }, 15_000)

  it('stops when an error listener captures each failure asynchronously', async () => {
    respond = 'error'

    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.on('error', () => posthog.captureException(new Error('send failed'), 'exit-user'))
      posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })`
    )

    expect(result.code).toBe(0)
    expect(eventRequests).toBeLessThanOrEqual(3)
  }, 15_000)

  it('sends nothing queued before an opt-out', async () => {
    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })
      posthog.metrics.count('exit-metric')
      await new Promise((resolve) => setTimeout(resolve, 50))
      await posthog.optOut()`
    )

    expect(result.code).toBe(0)
    expect(eventRequests).toBe(0)
  }, 15_000)

  it('leaves logs alone while the endpoint asks to wait', async () => {
    respond = 'throttle-logs'

    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', options)
      posthog.captureLog({ body: 'exit-log' })
      await posthog.flush()`
    )

    expect(result.code).toBe(0)
    expect(logRequests).toBe(1)
  }, 15_000)

  it('lets a shutdown started during the exit flush send with its own timeout', async () => {
    respond = 'slow'

    const result = await runChild(
      host,
      `const posthog = new PostHog('phc_exit_flush_test', { ...options, requestTimeout: 20000 })
      posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })
      posthog.metrics.count('exit-metric')
      process.once('beforeExit', () => posthog.shutdown())`
    )

    expect(result.code).toBe(0)
    expect(delivered.map((event) => event.event)).toEqual(['exit-event'])
  }, 20_000)

  it('lets flushed clients without a flush timer be collected', async () => {
    const result = await runChild(
      host,
      `let collected = 0
      const registry = new FinalizationRegistry(() => collected++)
      for (let i = 0; i < 50; i++) {
        const posthog = new PostHog('phc_exit_flush_test', { ...options, flushAt: 1, flushInterval: 0 })
        posthog.capture({ distinctId: 'exit-user', event: 'exit-event' })
        await posthog.flush()
        registry.register(posthog, undefined)
      }
      for (let i = 0; i < 5; i++) {
        globalThis.gc()
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      console.error('collected=' + collected)`,
      ['--expose-gc']
    )

    expect(result.code).toBe(0)
    expect(Number(/collected=(\d+)/.exec(result.stderr)?.[1])).toBeGreaterThan(40)
  }, 15_000)

  it('sends what an unreferenced client without a flush timer queued, even after garbage collection', async () => {
    const result = await runChild(
      host,
      `;(() => {
        new PostHog('phc_exit_flush_test', { ...options, flushInterval: 0 }).capture({ distinctId: 'exit-user', event: 'exit-event' })
      })()
      await new Promise((resolve) => setTimeout(resolve, 10))
      globalThis.gc()`,
      ['--expose-gc']
    )

    expect(result.code).toBe(0)
    expect(delivered.map((event) => event.event)).toEqual(['exit-event'])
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
        `const posthog = new PostHog('phc_exit_flush_test', { ...options, fetchRetryCount: 3, requestTimeout: 30000, traces: {} })
      ${capture}
      posthog.captureLog({ body: 'exit-log' })
      posthog.metrics.count('exit-metric')`
      )

      expect(result.code).toBe(0)
      const { exitFlushMs, ...summary } = JSON.parse(result.stdout)
      expect(exitFlushMs).toBeGreaterThanOrEqual(4000)
      // The 5s deadline cancels sends at 4.5s. Without it, exit would wait for the 30s requestTimeout, so this
      // bound proves the deadline fired while leaving a slow CI runner seconds of room.
      expect(exitFlushMs).toBeLessThan(15000)
      expect(summary).toEqual({ beforeExits: 2, listeners: 2 })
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
