import { PostHog } from '@/entrypoints/index.node'
import { HOLD_LIMIT_MS, MAX_HELD } from '@/extensions/bun-serve'
import { resetExceptionAutocapture } from '@/extensions/error-tracking/autocapture'
import { sentEvents as sentEventsFrom, v1Response } from '../utils'

vi.mock('../../version', () => ({ version: '1.2.3' }))

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

type ServeOptions = Record<string, any>
type FakeServer = { options: ServeOptions; reload: (next: ServeOptions) => void }

// Stands in for Bun's runtime, whose `serve` keeps the handlers it is given until a reload replaces them.
const installBun = (): { serve: (options: ServeOptions) => FakeServer } => {
  const bun = {
    serve: (options: ServeOptions): FakeServer => ({
      options,
      reload(next) {
        this.options = next
      },
    }),
  }
  ;(globalThis as any).Bun = bun
  return bun
}

const serve = (options: ServeOptions): FakeServer => (globalThis as any).Bun.serve(options)

const createPostHog = (options: Record<string, any> = {}, apiKey = 'TEST_API_KEY'): PostHog =>
  new PostHog(apiKey, {
    host: 'http://example.com',
    fetchRetryCount: 0,
    disableCompression: true,
    flushAt: 1,
    flushInterval: 0,
    enableExceptionAutocapture: true,
    ...options,
  })

const sentEvents = async (...clients: PostHog[]): Promise<any[]> => {
  await Promise.all(clients.map((client) => client.shutdown()))
  return sentEventsFrom(mockedFetch as any).filter((event) => event.event === '$exception')
}

// Calls a wrapped handler as Bun does, and returns what it threw.
const call = (server: FakeServer, handler: (...args: any[]) => unknown, request: Request): unknown => {
  try {
    handler.call(server, request, server)
  } catch (thrown) {
    return thrown
  }
  throw new Error('The handler did not throw')
}

const clients: PostHog[] = []

beforeEach(() => {
  mockedFetch.mockClear()
  mockedFetch.mockImplementation(() => Promise.resolve(v1Response()) as any)
})

afterEach(async () => {
  const activeClients = clients.splice(0)
  try {
    await Promise.all(activeClients.map((client) => client.shutdown()))
  } finally {
    resetExceptionAutocapture()
    delete (globalThis as any).Bun
    delete (globalThis as any)[Symbol.for('posthog-node.bun-serve.v1')]
  }
})

const track = (client: PostHog): PostHog => {
  clients.push(client)
  return client
}

describe('Bun.serve', () => {
  const throwing = (error: Error) => () => {
    throw error
  }
  const rejecting = (error: Error) => async () => {
    throw error
  }

  it.each([
    ['fetch', (error: Error) => serve({ fetch: throwing(error) }), (server: FakeServer) => server.options.fetch],
    ['async fetch', (error: Error) => serve({ fetch: rejecting(error) }), (server: FakeServer) => server.options.fetch],
    [
      'route',
      (error: Error) => serve({ routes: { '/orders': throwing(error) } }),
      (server: FakeServer) => server.options.routes['/orders'],
    ],
    [
      'method route',
      (error: Error) => serve({ routes: { '/orders': { POST: rejecting(error) } } }),
      (server: FakeServer) => server.options.routes['/orders'].POST,
    ],
    [
      'reloaded fetch',
      (error: Error) => {
        const server = serve({ fetch: () => new Response('ok') })
        server.reload({ fetch: throwing(error) })
        return server
      },
      (server: FakeServer) => server.options.fetch,
    ],
  ])('captures what a %s handler throws, with its request, and throws it on to Bun', async (_case, start, handler) => {
    installBun()
    const posthog = track(createPostHog())
    const error = new Error('Quantity must be a whole number')
    const server = start(error)
    const request = new Request('https://shop.example/orders?token=secret', { method: 'POST' })

    await expect(async () => handler(server).call(server, request, server)).rejects.toBe(error)
    const [event] = await sentEvents(posthog)

    expect(event.properties).toMatchObject({
      $request_method: 'POST',
      $request_path: '/orders',
      $exception_source: 'bun.serve',
    })
    expect(event.properties.$exception_list[0].mechanism).toMatchObject({ type: 'middleware', handled: false })
  })

  it("lets the app's own captureException in its error handler win, with the identity and properties it passes", async () => {
    installBun()
    const posthog = track(createPostHog())
    const server = serve({
      fetch: throwing(new Error('Stock ledger out of balance')),
      error: (thrown: unknown) => {
        posthog.captureException(thrown, { distinctId: 'user-42', properties: { checkout_step: 'payment' } })
        return new Response('failed', { status: 500 })
      },
    })

    server.options.error(call(server, server.options.fetch, new Request('https://shop.example/orders')))
    const events = await sentEvents(posthog)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ distinct_id: 'user-42', properties: { checkout_step: 'payment' } })
    expect(events[0].properties.$exception_source).toBeUndefined()
  })

  const settle = async () => {
    await vi.runOnlyPendingTimersAsync()
    await vi.runOnlyPendingTimersAsync()
  }

  const capturingAndRethrowing = (posthog: PostHog) => () => {
    const error = new Error('Stock ledger out of balance')
    posthog.captureException(error, { distinctId: 'user-42' })
    throw error
  }

  // The turn record that makes the app's capture win clears after two turns, and `settle` runs past it.
  it.each<[string, (posthog: PostHog) => () => never, (posthog: PostHog, thrown: unknown) => Promise<void>]>([
    [
      'captures after an await',
      () => throwing(new Error('Stock ledger out of balance')),
      async (posthog, thrown) => {
        await settle()
        posthog.captureException(thrown, { distinctId: 'user-42' })
      },
    ],
    [
      'captures, then awaits past the end of the turn',
      () => throwing(new Error('Stock ledger out of balance')),
      async (posthog, thrown) => {
        posthog.captureException(thrown, { distinctId: 'user-42' })
        await settle()
      },
    ],
    [
      'awaits a flush, then captures',
      () => throwing(new Error('Stock ledger out of balance')),
      async (posthog, thrown) => {
        await posthog.flush()
        await settle()
        posthog.captureException(thrown, { distinctId: 'user-42' })
      },
    ],
    [
      'awaits past the end of the turn after the fetch handler captured and rethrew',
      capturingAndRethrowing,
      async () => {
        await settle()
      },
    ],
  ])("lets the app's own captureException win when an async error handler %s", async (_case, fetch, handle) => {
    installBun()
    const posthog = track(createPostHog())
    const server = serve({
      fetch: fetch(posthog),
      error: async (thrown: unknown) => {
        await handle(posthog, thrown)
        return new Response('failed', { status: 500 })
      },
    })

    const response = server.options.error(
      call(server, server.options.fetch, new Request('https://shop.example/orders'))
    )
    await expect(response).resolves.toBeInstanceOf(Response)
    const events = await sentEvents(posthog)

    expect(events).toHaveLength(1)
    expect(events[0].distinct_id).toBe('user-42')
    expect(events[0].properties.$exception_source).toBeUndefined()
  })

  const sentSoFar = (): any[] => sentEventsFrom(mockedFetch as any).filter((event) => event.event === '$exception')
  const stalling = () => new Promise<Response>(() => undefined)

  it('keeps the error of an async error handler that never settles out of flushes until the hold limit', async () => {
    installBun()
    const posthog = track(createPostHog())
    const server = serve({ fetch: throwing(new Error('Stock ledger out of balance')), error: stalling })

    void server.options.error(call(server, server.options.fetch, new Request('https://shop.example/orders')))
    await settle()
    await posthog.flush()
    expect(sentSoFar()).toHaveLength(0)

    vi.setSystemTime(Date.now() + HOLD_LIMIT_MS)
    await posthog.flush()

    expect(sentSoFar()).toHaveLength(1)
    expect(sentSoFar()[0].properties.$exception_source).toBe('bun.serve')
  })

  it('holds no more than MAX_HELD errors for error handlers that never settle', async () => {
    installBun()
    track(createPostHog())
    let failures = 0
    const server = serve({
      fetch: () => {
        // Pre-populate `stack` so shutting down MAX_HELD held errors in afterEach does not invoke
        // Vitest's source-mapped Error.prepareStackTrace (with Error.stackTraceLimit = 100) 1,000 times.
        const error = new Error(`Stock ledger out of balance ${failures++}`)
        error.stack = `Error: ${error.message}\n    at fetch (/app/server.ts:1:1)`
        throw error
      },
      error: stalling,
    })

    for (let i = 0; i <= MAX_HELD; i++) {
      void server.options.error(call(server, server.options.fetch, new Request('https://shop.example/orders')))
    }
    await settle()

    expect((globalThis as any)[Symbol.for('posthog-node.bun-serve.v1')].pending.size).toBe(MAX_HELD)
  })

  it('still captures after an async error handler that does not capture, and passes its rejection on', async () => {
    installBun()
    const posthog = track(createPostHog())
    const failure = new Error('handler failed')
    const server = serve({
      fetch: throwing(new Error('Stock ledger out of balance')),
      error: async (_thrown: unknown, mode?: string) => {
        await settle()
        if (mode === 'reject') {
          throw failure
        }
        return new Response('failed', { status: 500 })
      },
    })

    const thrown = call(server, server.options.fetch, new Request('https://shop.example/orders'))
    await expect(server.options.error(thrown)).resolves.toBeInstanceOf(Response)
    const events = await sentEvents(posthog)

    expect(events).toHaveLength(1)
    expect(events[0].properties.$exception_source).toBe('bun.serve')

    const other = serve({ fetch: throwing(new Error('Second')), error: server.options.error })
    await expect(
      other.options.error(call(other, other.options.fetch, new Request('https://shop.example/x')), 'reject')
    ).rejects.toBe(failure)
  })

  it('captures each request that throws the same error object', async () => {
    installBun()
    const posthog = track(createPostHog())
    const server = serve({ fetch: throwing(new Error('Session expired')) })

    for (const path of ['/orders/1', '/orders/2']) {
      call(server, server.options.fetch, new Request(`https://shop.example${path}`))
    }

    // The two events are built concurrently, so either can be sent first.
    const paths = (await sentEvents(posthog)).map((event) => event.properties.$request_path)
    expect(paths.sort()).toEqual(['/orders/1', '/orders/2'])
  })

  it('captures through the client whose request context is active, among the clients of one project', async () => {
    installBun()
    const first = track(createPostHog())
    const contextual = track(createPostHog())
    const server = serve({ fetch: throwing(new Error('Card declined')) })

    contextual.withContext({ distinctId: 'shopper-7' }, () =>
      call(server, server.options.fetch, new Request('https://shop.example/checkout'))
    )
    await vi.runOnlyPendingTimersAsync()

    expect(await sentEvents(first, contextual)).toMatchObject([{ distinct_id: 'shopper-7' }])
  })

  it("keeps a visitor's opt-out when the handler removes their cookies before it throws", async () => {
    installBun()
    const posthog = track(createPostHog({ readPostHogCookie: true }))
    const server = serve({
      fetch: (request: Request) => {
        // As a handler might before it forwards the request upstream.
        request.headers.delete('cookie')
        throw new Error('Upstream refused the order')
      },
    })
    const request = new Request('https://shop.example/orders', {
      headers: {
        cookie: '__ph_opt_in_out_TEST_API_KEY=0',
        'x-posthog-distinct-id': 'shopper-7',
        'user-agent': 'TestAgent/1.0',
      },
    })

    call(server, server.options.fetch, request)
    const [event] = await sentEvents(posthog)

    expect(event.distinct_id).not.toBe('shopper-7')
    expect(event.properties).not.toHaveProperty('$user_agent')
    expect(event.properties.$process_person_profile).toBe(false)
  })

  it('captures nothing, and warns once, while clients of two projects capture exceptions', async () => {
    installBun()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const shop = track(createPostHog())
    const billing = track(createPostHog({}, 'OTHER_API_KEY'))
    const server = serve({ fetch: throwing(new Error('Order 7412 belongs to another customer')) })

    for (const path of ['/orders/7412', '/orders/7413']) {
      call(server, server.options.fetch, new Request(`https://shop.example${path}`))
    }

    try {
      expect(await sentEvents(shop, billing)).toEqual([])
      expect(warn.mock.calls.filter(([message]) => String(message).includes('more than one project'))).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('applies the exception rate limiter, and enriches only the exceptions it lets through', async () => {
    installBun()
    const posthog = track(createPostHog({ exceptionRateLimiterBucketSize: 3 }))
    const server = serve({ fetch: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')) })
    const enrichFrames = vi.spyOn(posthog.getErrorPropertiesBuilder(), 'modifyFrames')

    for (let request = 0; request < 6; request++) {
      await server.options.fetch.call(server, new Request('https://shop.example/orders'), server).catch(() => undefined)
    }

    // A bucket of 3 lets 2 through before the limiter drops the rest, as for process exception autocapture.
    expect(await sentEvents(posthog)).toHaveLength(2)
    // The limiter turns the rest down before their frames are enriched, which reads source files.
    expect(enrichFrames).toHaveBeenCalledTimes(2)
  })

  class LoopbackOptions {
    fetch(): Response {
      return new Response('ok')
    }
    get hostname(): string {
      return '127.0.0.1'
    }
  }

  const hostnames = new WeakMap<object, string>()
  class KeyedOptions {
    fetch(): Response {
      return new Response('ok')
    }
    get hostname(): string | undefined {
      return hostnames.get(this)
    }
  }
  const keyedOptions = (): KeyedOptions => {
    const options = new KeyedOptions()
    hostnames.set(options, '127.0.0.1')
    return options
  }

  it.each([
    [
      'a non-enumerable option',
      () => Object.defineProperty({ fetch: () => new Response('ok') }, 'hostname', { value: '127.0.0.1' }),
    ],
    ['a getter on a class', () => new LoopbackOptions()],
    ['a getter whose this keys a WeakMap', keyedOptions],
  ])('keeps %s that a copy of the options would drop', (_case, options) => {
    installBun()
    track(createPostHog())

    expect(serve(options()).options.hostname).toBe('127.0.0.1')
  })

  const methodHandlers = new WeakMap<object, unknown>()
  const keyedMethods = (handler: () => never): Record<string, unknown> => {
    const methods = {
      get GET(): unknown {
        return methodHandlers.get(this)
      },
    }
    methodHandlers.set(methods, handler)
    return methods
  }

  it.each([
    [
      'not enumerable',
      (handler: () => never) => Object.defineProperty({}, 'GET', { value: handler, enumerable: false }),
    ],
    ['a getter whose this keys a WeakMap', keyedMethods],
  ])('keeps a method handler that is %s, and captures what it throws', async (_case, methods) => {
    installBun()
    const posthog = track(createPostHog())
    const error = new Error('Admin session missing')
    const server = serve({ routes: { '/admin': methods(throwing(error) as () => never) } })

    expect(call(server, server.options.routes['/admin'].GET, new Request('https://shop.example/admin'))).toBe(error)
    expect(await sentEvents(posthog)).toHaveLength(1)
  })

  it('reloads the server that reload is called on', async () => {
    installBun()
    track(createPostHog())
    const server = serve({ fetch: () => new Response('public') })
    const internal = { options: {} as ServeOptions }

    server.reload.call(internal, { fetch: () => new Response('internal') })
    const request = new Request('https://shop.example/')

    expect(await server.options.fetch(request).text()).toBe('public')
    expect(await internal.options.fetch(request).text()).toBe('internal')
  })

  it('captures for the clients of a second copy of the SDK, through the wrapper the first copy installed', async () => {
    installBun()
    vi.resetModules()
    const firstCopy = await import('@/extensions/bun-serve')
    vi.resetModules()
    const secondCopy = await import('@/extensions/bun-serve')
    const first = track(createPostHog({ enableExceptionAutocapture: false }))
    const second = track(createPostHog({ enableExceptionAutocapture: false }))
    firstCopy.instrumentBunServe(first).stop()
    secondCopy.instrumentBunServe(second)
    const server = serve({ fetch: throwing(new Error('Inventory sync failed')) })

    call(server, server.options.fetch, new Request('https://shop.example/inventory'))
    await vi.runOnlyPendingTimersAsync()

    expect(await sentEvents(second)).toHaveLength(1)
  })

  it('leaves Bun.serve alone when exception autocapture is off', () => {
    const bun = installBun()
    const original = bun.serve
    track(createPostHog({ enableExceptionAutocapture: false }))

    expect(bun.serve).toBe(original)
  })
})
