import type { IncomingHttpHeaders } from 'node:http'
import { defer, of, throwError, lastValueFrom } from 'rxjs'

import { PostHog } from '@/entrypoints/index.node'
import { anyCaptureUrl, captureRequests, lastSentBatch, v1Response } from '../utils'
import { PostHogInterceptor } from '@/extensions/nestjs'

vi.mock('../../version', () => ({ version: '1.2.3' }))

const mockedFetch = vi.spyOn(globalThis, 'fetch').mockImplementation()

/**
 * Deterministically drains all pending promises (including async chains like
 * captureException's buildEventMessage) and flushes any remaining queued events.
 */
const waitForFlushTimer = async (posthog: PostHog): Promise<void> => {
  await posthog.shutdown()
}

const getLastBatchEvents = (): any[] | undefined => {
  expect(mockedFetch).toHaveBeenCalledWith(anyCaptureUrl, expect.objectContaining({ method: 'POST' }))
  return lastSentBatch(mockedFetch)
}

const createMockContext = (overrides?: {
  headers?: IncomingHttpHeaders
  url?: string
  method?: string
  path?: string
  statusCode?: number
  remoteAddress?: string
}) => {
  const request = {
    url: overrides?.url ?? '/test-path',
    method: overrides?.method ?? 'GET',
    path: overrides?.path ?? '/test-path',
    headers: overrides?.headers ?? {},
    socket: { remoteAddress: overrides?.remoteAddress ?? '127.0.0.1' },
  }
  const response = {
    statusCode: overrides?.statusCode ?? 500,
  }
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  }
}

const createMockCallHandler = (error?: Error) => ({
  handle: () => (error ? throwError(() => error) : of(undefined)),
})

const COOKIE_IDS = { sessionId: 'cookie-session', distinctId: 'user-from-cookie' }
const NO_IDS = { sessionId: undefined, distinctId: undefined }
const BOTH_TRACING_HEADERS = { 'x-posthog-session-id': 'header-session', 'x-posthog-distinct-id': 'header-user' }

const createPostHog = (options: Record<string, any> = {}): PostHog =>
  new PostHog('TEST_API_KEY', {
    host: 'http://example.com',
    fetchRetryCount: 0,
    disableCompression: true,
    flushAt: 1,
    flushInterval: 0,
    ...options,
  })

describe('PostHogInterceptor', () => {
  let posthog: PostHog

  beforeEach(() => {
    posthog = createPostHog()

    mockedFetch.mockResolvedValue(v1Response())
  })

  afterEach(async () => {
    await posthog.shutdown()
  })

  describe('context propagation', () => {
    it('should set context from request headers', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext({
        headers: {
          'x-posthog-session-id': 'session-123',
          'x-posthog-distinct-id': 'user-456',
          'user-agent': 'TestAgent/1.0',
        },
        url: '/api/test',
        method: 'POST',
        path: '/api/test',
        remoteAddress: '192.168.1.1',
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))

      expect(capturedContext).toBeDefined()
      expect(capturedContext.sessionId).toBe('session-123')
      expect(capturedContext.distinctId).toBe('user-456')
      expect(capturedContext.properties.$current_url).toBe('/api/test')
      expect(capturedContext.properties.$request_method).toBe('POST')
      expect(capturedContext.properties.$request_path).toBe('/api/test')
      expect(capturedContext.properties.$user_agent).toBe('TestAgent/1.0')
      expect(capturedContext.properties.$ip).toBe('192.168.1.1')
    })

    it.each([
      {
        name: 'reads the posthog-js cookie when readPostHogCookie is on',
        readPostHogCookie: true,
        expected: COOKIE_IDS,
      },
      { name: 'ignores the posthog-js cookie by default', readPostHogCookie: undefined, expected: NO_IDS },
      {
        name: 'reads the cookie, not the tracing headers, when captureTracingHeaders is false',
        readPostHogCookie: true,
        captureTracingHeaders: false,
        tracingHeaders: BOTH_TRACING_HEADERS,
        expected: COOKIE_IDS,
      },
      {
        name: 'reads neither the tracing headers nor the cookie when both are off',
        readPostHogCookie: undefined,
        captureTracingHeaders: false,
        tracingHeaders: BOTH_TRACING_HEADERS,
        expected: NO_IDS,
      },
      {
        name: 'uses only the tracing headers when a request has one, never the cookie',
        readPostHogCookie: true,
        tracingHeaders: { 'x-posthog-session-id': 'header-session' },
        expected: { sessionId: 'header-session', distinctId: undefined },
      },
    ])('should $name', async ({ readPostHogCookie, captureTracingHeaders, tracingHeaders, expected }) => {
      await posthog.shutdown()
      posthog = createPostHog({ readPostHogCookie, captureTracingHeaders })
      const interceptor = new PostHogInterceptor(posthog)
      const now = Date.now()
      const cookieValue = encodeURIComponent(
        JSON.stringify({
          distinct_id: 'user-from-cookie',
          $user_state: 'identified',
          $sesid: [now, 'cookie-session', now],
        })
      )
      const context = createMockContext({
        headers: { ...tracingHeaders, cookie: `ph_TEST_API_KEY_posthog=${cookieValue}` },
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))

      expect(capturedContext.sessionId).toBe(expected.sessionId)
      expect(capturedContext.distinctId).toBe(expected.distinctId)
    })

    it.each([
      {
        name: 'strips request path search and preserves URL hash by default',
        options: {},
        expectedCurrentUrl: '/api/test?token=secret#details',
        expectedRequestPath: '/api/test#details',
      },
      {
        name: 'strips request URL hashes when disableCaptureUrlHashes is enabled',
        options: { disableCaptureUrlHashes: true },
        expectedCurrentUrl: '/api/test?token=secret',
        expectedRequestPath: '/api/test',
      },
    ])('should $name', async ({ options, expectedCurrentUrl, expectedRequestPath }) => {
      await posthog.shutdown()
      posthog = createPostHog(options)
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext({
        url: '/api/test?token=secret#details',
        path: '/api/test?token=secret#details',
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))

      expect(capturedContext.properties.$current_url).toBe(expectedCurrentUrl)
      expect(capturedContext.properties.$request_path).toBe(expectedRequestPath)
    })

    it('should sanitize tracing headers and only include present values', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const longDistinctId = ` ${'u'.repeat(1105)} `
      const context = createMockContext({
        headers: {
          'x-posthog-session-id': [' \u0000 session-123\t ', 'ignored'],
          'x-posthog-distinct-id': longDistinctId,
          'user-agent': ['Test\u0000Agent/1.0'],
        },
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))

      expect(capturedContext.sessionId).toBe('session-123')
      expect(capturedContext.distinctId).toBe('u'.repeat(1000))
      expect(capturedContext.properties.$user_agent).toBe('Test\u0000Agent/1.0')
    })

    it('should omit invalid tracing header values', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext({
        headers: {
          'x-posthog-session-id': ' \u0000\t ',
          'x-posthog-distinct-id': [],
        },
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))

      expect(capturedContext.sessionId).toBeUndefined()
      expect(capturedContext.distinctId).toBeUndefined()
    })

    it('should propagate context to capture calls in handler', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext({
        headers: {
          'x-posthog-session-id': 'session-abc',
          'x-posthog-distinct-id': 'user-xyz',
        },
      })

      const handler = {
        handle: () => {
          posthog.capture({ event: 'handler_event' })
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toBeDefined()

      const event = batchEvents!.find((e: any) => e.event === 'handler_event')
      expect(event).toBeDefined()
      expect(event.distinct_id).toBe('user-xyz')
      expect(event.properties.$session_id).toBe('session-abc')
    })

    it('should isolate request contexts when observables are created before subscription', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const capturedContexts: Record<string, any> = {}
      const createHandler = (request: string) => ({
        handle: () =>
          defer(() => {
            capturedContexts[request] = posthog.getContext()
            return of(request)
          }),
      })

      const firstRequest = interceptor.intercept(
        createMockContext({
          headers: {
            'x-posthog-session-id': 'session-first',
            'x-posthog-distinct-id': 'user-first',
          },
          path: '/first',
        }),
        createHandler('first')
      )
      const secondRequest = interceptor.intercept(
        createMockContext({
          headers: {
            'x-posthog-session-id': 'session-second',
            'x-posthog-distinct-id': 'user-second',
          },
          path: '/second',
        }),
        createHandler('second')
      )

      await lastValueFrom(firstRequest)
      await lastValueFrom(secondRequest)

      expect(capturedContexts.first).toMatchObject({
        sessionId: 'session-first',
        distinctId: 'user-first',
        properties: { $request_path: '/first' },
      })
      expect(capturedContexts.second).toMatchObject({
        sessionId: 'session-second',
        distinctId: 'user-second',
        properties: { $request_path: '/second' },
      })
    })

    it('should keep tracing headers over ambient identity and never leak ambient properties', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const capturedContexts: Record<string, any> = {}
      const createHandler = (request: string) => ({
        handle: () =>
          defer(() => {
            capturedContexts[request] = posthog.getContext()
            return of(request)
          }),
      })

      await posthog.withContext(
        {
          sessionId: 'ambient-session',
          distinctId: 'ambient-user',
          properties: { ambient: true },
        },
        async () => {
          const headerRequest = interceptor.intercept(
            createMockContext({
              headers: {
                'x-posthog-session-id': 'request-session',
                'x-posthog-distinct-id': 'request-user',
              },
            }),
            createHandler('with-headers')
          )
          const headerlessRequest = interceptor.intercept(
            createMockContext({ headers: {}, path: '/headerless' }),
            createHandler('headerless')
          )

          await lastValueFrom(headerRequest)
          await lastValueFrom(headerlessRequest)

          expect(capturedContexts['with-headers']).toMatchObject({
            sessionId: 'request-session',
            distinctId: 'request-user',
          })
          expect(capturedContexts['with-headers'].properties.ambient).toBeUndefined()
          // Without headers, identity already in the context fills in, but its properties don't leak.
          expect(capturedContexts.headerless).toMatchObject({
            sessionId: 'ambient-session',
            distinctId: 'ambient-user',
            properties: { $request_path: '/headerless' },
          })
          expect(capturedContexts.headerless.properties.ambient).toBeUndefined()
        }
      )
    })

    it('should pass through successful responses', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext()
      const handler = { handle: () => of({ success: true }) }

      const result = await lastValueFrom(interceptor.intercept(context, handler))
      expect(result).toEqual({ success: true })
    })

    it('should not capture exceptions by default', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const error = new Error('should not be captured')
      const context = createMockContext()

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchCalls = captureRequests(mockedFetch)
      expect(batchCalls.length).toBe(0)
    })

    it('should extract first IP from comma-separated x-forwarded-for', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const context = createMockContext({
        headers: { 'x-forwarded-for': '10.0.0.1, 172.16.0.1, 192.168.1.1' },
      })

      let capturedContext: any
      const handler = {
        handle: () => {
          capturedContext = posthog.getContext()
          return of({ success: true })
        },
      }

      await lastValueFrom(interceptor.intercept(context, handler))
      expect(capturedContext.properties.$ip).toBe('10.0.0.1')
    })
  })

  describe('request identity', () => {
    const createCapturingHandler = (seen: { context?: any }) => ({
      handle: () =>
        defer(() => {
          seen.context = posthog.getContext()
          return of(undefined)
        }),
    })

    it('should use getDistinctId over tracing headers and existing context', async () => {
      const interceptor = new PostHogInterceptor(posthog, {
        captureExceptions: true,
        getDistinctId: (request) => request.user?.id,
      })
      const context = createMockContext({ headers: { 'x-posthog-distinct-id': 'header-user' } })
      ;(context.switchToHttp().getRequest() as any).user = { id: 'auth-user' }
      const seen: { context?: any } = {}

      await posthog.withContext({ distinctId: 'middleware-user' }, () =>
        lastValueFrom(interceptor.intercept(context, createCapturingHandler(seen)))
      )
      expect(seen.context.distinctId).toBe('auth-user')

      const error = new Error('resolver error')
      await expect(
        posthog.withContext({ distinctId: 'middleware-user' }, () =>
          lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))
        )
      ).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const event = getLastBatchEvents()!.find((e) => e.event === '$exception')
      expect(event.distinct_id).toBe('auth-user')
    })

    it('should use identity set before the interceptor when there is no tracing header', async () => {
      const interceptor = new PostHogInterceptor(posthog, { captureExceptions: true })
      const error = new Error('middleware identity error')
      const seen: { context?: any } = {}

      await posthog.withContext({ distinctId: 'middleware-user', sessionId: 'middleware-session' }, () =>
        lastValueFrom(interceptor.intercept(createMockContext({ headers: {} }), createCapturingHandler(seen)))
      )
      expect(seen.context).toMatchObject({ distinctId: 'middleware-user', sessionId: 'middleware-session' })

      await expect(
        posthog.withContext({ distinctId: 'middleware-user' }, () =>
          lastValueFrom(interceptor.intercept(createMockContext({ headers: {} }), createMockCallHandler(error)))
        )
      ).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const event = getLastBatchEvents()!.find((e) => e.event === '$exception')
      expect(event.distinct_id).toBe('middleware-user')
    })

    it('should keep a nonblank getDistinctId result verbatim', async () => {
      const interceptor = new PostHogInterceptor(posthog, { getDistinctId: () => ' padded-user ' })
      const seen: { context?: any } = {}

      await lastValueFrom(interceptor.intercept(createMockContext({ headers: {} }), createCapturingHandler(seen)))

      expect(seen.context.distinctId).toBe(' padded-user ')
    })

    it('should end inherited identity when the context it came from ends', async () => {
      const interceptor = new PostHogInterceptor(posthog)
      const controller = new AbortController()
      const seen: { before?: any; after?: any } = {}
      const handler = {
        handle: () =>
          defer(() => {
            seen.before = posthog.getContext()
            controller.abort()
            seen.after = posthog.getContext()
            return of(undefined)
          }),
      }

      await posthog.withContext(
        { distinctId: 'middleware-user' },
        () => lastValueFrom(interceptor.intercept(createMockContext({ headers: {} }), handler)),
        { signal: controller.signal }
      )

      expect(seen.before?.distinctId).toBe('middleware-user')
      expect(seen.after).toBeUndefined()
    })

    it('should not label an exception with inherited identity after the context it came from ends', async () => {
      const interceptor = new PostHogInterceptor(posthog, { captureExceptions: true })
      const controller = new AbortController()
      const error = new Error('after abort')
      const handler = {
        handle: () =>
          defer(() => {
            controller.abort()
            return throwError(() => error)
          }),
      }

      await expect(
        posthog.withContext(
          { distinctId: 'middleware-user' },
          () => lastValueFrom(interceptor.intercept(createMockContext({ headers: {} }), handler)),
          { signal: controller.signal }
        )
      ).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const event = getLastBatchEvents()!.find((e) => e.event === '$exception')
      expect(event.distinct_id).not.toBe('middleware-user')
    })

    it.each([
      ['returns undefined', () => undefined],
      ['returns an empty string', () => '  '],
      [
        'throws',
        () => {
          throw new Error('resolver failed')
        },
      ],
    ])('should fall back to the tracing header when getDistinctId %s', async (_name, getDistinctId) => {
      const interceptor = new PostHogInterceptor(posthog, { getDistinctId })
      const seen: { context?: any } = {}

      await lastValueFrom(
        interceptor.intercept(
          createMockContext({ headers: { 'x-posthog-distinct-id': 'header-user' } }),
          createCapturingHandler(seen)
        )
      )

      expect(seen.context.distinctId).toBe('header-user')
    })
  })

  describe('exception capture (captureExceptions: true)', () => {
    let interceptor: PostHogInterceptor

    beforeEach(() => {
      interceptor = new PostHogInterceptor(posthog, { captureExceptions: true })
    })

    it('should capture exception with correct properties', async () => {
      const error = new Error('test NestJS error')
      const context = createMockContext({
        headers: {
          'x-posthog-session-id': 'session-123',
          'x-posthog-distinct-id': 'user-456',
          'user-agent': 'TestAgent/1.0',
        },
        url: '/api/test',
        method: 'POST',
        path: '/api/test',
        statusCode: 500,
        remoteAddress: '192.168.1.1',
      })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toBeDefined()
      expect(batchEvents!.length).toBe(1)

      const event = batchEvents![0]
      expect(event.event).toBe('$exception')
      expect(event.distinct_id).toBe('user-456')
      expect(event.properties.$session_id).toBe('session-123')
      expect(event.properties.$current_url).toBe('/api/test')
      expect(event.properties.$request_method).toBe('POST')
      expect(event.properties.$request_path).toBe('/api/test')
      expect(event.properties.$user_agent).toBe('TestAgent/1.0')
      expect(event.properties.$response_status_code).toBe(500)
      expect(event.properties.$ip).toBe('192.168.1.1')
      expect(event.properties.$exception_list).toBeDefined()
    })

    it('should skip previously captured errors', async () => {
      const error = new Error('already captured') as any
      error.__posthog_previously_captured_error = true
      const context = createMockContext()

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchCalls = captureRequests(mockedFetch)
      expect(batchCalls.length).toBe(0)
    })

    it('should re-throw the exception', async () => {
      const error = new Error('should be re-thrown')
      const context = createMockContext()

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
    })

    it('should handle missing headers gracefully', async () => {
      const error = new Error('no headers error')
      const context = createMockContext({ headers: {} })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toBeDefined()
      expect(batchEvents!.length).toBe(1)

      const event = batchEvents![0]
      expect(event.event).toBe('$exception')
      expect(event.distinct_id).toBeDefined()
      expect(event.properties.$session_id).toBeUndefined()
      expect(event.properties.$user_agent).toBeUndefined()
    })

    it('should use x-forwarded-for over socket remoteAddress', async () => {
      const error = new Error('ip test error')
      const context = createMockContext({
        headers: { 'x-forwarded-for': '10.0.0.1' },
        remoteAddress: '127.0.0.1',
      })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents![0].properties.$ip).toBe('10.0.0.1')
    })

    it('should extract first IP from comma-separated x-forwarded-for', async () => {
      const error = new Error('multi ip error')
      const context = createMockContext({
        headers: { 'x-forwarded-for': '10.0.0.1, 172.16.0.1, 192.168.1.1' },
      })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents![0].properties.$ip).toBe('10.0.0.1')
    })

    it('should skip 4xx HttpException-like errors by default', async () => {
      const error: any = new Error('Not Found')
      error.getStatus = () => 404
      const context = createMockContext()

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchCalls = captureRequests(mockedFetch)
      expect(batchCalls.length).toBe(0)
    })

    it('should skip 4xx http-errors exceptions by default', async () => {
      const error = Object.assign(new Error('Not Found'), { status: 404, statusCode: 404, expose: true })
      const context = createMockContext({ statusCode: 200 })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toBe(error)
      await waitForFlushTimer(posthog)

      expect(captureRequests(mockedFetch)).toHaveLength(0)
    })

    it('should capture the status of 5xx http-errors exceptions', async () => {
      const error = Object.assign(new Error('Service Unavailable'), { status: 503, statusCode: 503, expose: false })
      const context = createMockContext({ statusCode: 200 })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toBe(error)
      await waitForFlushTimer(posthog)

      expect(getLastBatchEvents()![0].properties.$response_status_code).toBe(503)
    })

    it('should not interpret an application error with only statusCode as an http-errors exception', async () => {
      const error = Object.assign(new Error('Application error'), { statusCode: 404 })
      const context = createMockContext({ statusCode: 500 })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toBe(error)
      await waitForFlushTimer(posthog)

      expect(getLastBatchEvents()![0].properties.$response_status_code).toBe(500)
    })

    it('should capture 5xx HttpException-like errors', async () => {
      const error: any = new Error('Service Unavailable')
      error.getStatus = () => 503
      const context = createMockContext({ statusCode: 200 })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toBeDefined()
      expect(batchEvents![0].event).toBe('$exception')
      expect(batchEvents![0].properties.$response_status_code).toBe(503)
    })
  })

  describe('exception capture with custom minStatusToCapture', () => {
    it('should capture http-errors 4xx exceptions when configured to include them', async () => {
      const interceptor = new PostHogInterceptor(posthog, { captureExceptions: { minStatusToCapture: 400 } })
      const error = Object.assign(new Error('Not Found'), { status: 404, statusCode: 404, expose: true })
      const context = createMockContext({ statusCode: 200 })

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toBe(error)
      await waitForFlushTimer(posthog)

      expect(getLastBatchEvents()![0].properties.$response_status_code).toBe(404)
    })

    it('should capture 4xx when minStatusToCapture is set to 400', async () => {
      const interceptor = new PostHogInterceptor(posthog, {
        captureExceptions: { minStatusToCapture: 400 },
      })
      const error: any = new Error('Not Found')
      error.getStatus = () => 404
      const context = createMockContext()

      await expect(lastValueFrom(interceptor.intercept(context, createMockCallHandler(error)))).rejects.toThrow(error)
      await waitForFlushTimer(posthog)

      const batchEvents = getLastBatchEvents()
      expect(batchEvents).toBeDefined()
      expect(batchEvents![0].event).toBe('$exception')
      expect(batchEvents![0].properties.$response_status_code).toBe(404)
    })
  })
})
