import { PostHog } from '@/entrypoints/index.node'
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

const createPostHog = (options: Record<string, any> = {}): PostHog =>
  new PostHog('TEST_API_KEY', {
    host: 'http://example.com',
    fetchRetryCount: 0,
    disableCompression: true,
    flushAt: 1,
    flushInterval: 0,
    enableExceptionAutocapture: true,
    ...options,
  })

const sentEvents = async (posthog: PostHog): Promise<any[]> => {
  await posthog.shutdown()
  return sentEventsFrom(mockedFetch as any)
}

let posthog: PostHog

beforeEach(() => {
  mockedFetch.mockClear()
  mockedFetch.mockImplementation(() => Promise.resolve(v1Response()) as any)
})

afterEach(async () => {
  await posthog?.shutdown()
  resetExceptionAutocapture()
  delete (globalThis as any).Bun
})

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
    posthog = createPostHog()
    const error = new Error('Quantity must be a whole number')
    const server = start(error)
    const request = new Request('https://shop.example/orders?token=secret', { method: 'POST' })

    await expect(async () => handler(server).call(server, request, server)).rejects.toBe(error)
    const [event] = await sentEvents(posthog)

    expect(event.event).toBe('$exception')
    expect(event.properties).toMatchObject({
      $request_method: 'POST',
      $request_path: '/orders',
      $exception_source: 'bun.serve',
    })
    expect(event.properties.$exception_list[0].mechanism).toMatchObject({ type: 'middleware', handled: false })
  })

  it("skips the app's own captureException of the error in its error handler", async () => {
    installBun()
    posthog = createPostHog()
    const error = new Error('Stock ledger out of balance')
    const server = serve({
      fetch: throwing(error),
      error: (thrown: unknown) => {
        posthog.captureException(thrown)
        return new Response('failed', { status: 500 })
      },
    })

    try {
      server.options.fetch.call(server, new Request('https://shop.example/orders'), server)
    } catch (thrown) {
      server.options.error(thrown)
    }

    expect(await sentEvents(posthog)).toHaveLength(1)
  })

  it('leaves Bun.serve alone when exception autocapture is off', () => {
    const bun = installBun()
    const original = bun.serve
    posthog = createPostHog({ enableExceptionAutocapture: false })

    expect(bun.serve).toBe(original)
  })
})
