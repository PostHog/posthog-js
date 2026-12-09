/**
 * @vitest-environment jsdom
 */

import { waitForPromises } from '@posthog/core/testing'
import { PostHogPersistedProperty } from '@posthog/core'
import { PostHog } from '../src'

describe('PostHogWeb', () => {
  let fetch: vi.Mock
  vi.useRealTimers()

  beforeEach(() => {
    ;(global as any).window.fetch = fetch = vi.fn(async (url) => {
      let res: any = { status: 'ok' }
      if (url.includes('flags')) {
        res = {
          featureFlags: {
            'feature-1': true,
            'feature-2': true,
            'json-payload': true,
            'feature-variant': 'variant',
          },
          // NOTE: Aren't these supposed to be strings?

          featureFlagPayloads: {
            'feature-1': {
              color: 'blue',
            },
            'json-payload': {
              a: 'payload',
            },
            'feature-variant': 5,
          },
        }
      }

      return {
        status: 200,
        json: () => Promise.resolve(res),
      }
    })
  })

  describe('init', () => {
    it('should initialise', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        flushAt: 1,
      })
      expect(posthog.optedOut).toEqual(false)

      posthog.capture('test')

      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    })

    it('should load feature flags on init', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        flushAt: 1,
      })

      await waitForPromises()

      expect(fetch).toHaveBeenCalledWith('https://us.i.posthog.com/flags/?v=2', {
        body: JSON.stringify({
          token: 'TEST_API_KEY',
          distinct_id: posthog.getDistinctId(),
          groups: {},
          person_properties: {},
          group_properties: {},
          $anon_distinct_id: posthog.getAnonymousId(),
        }),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: expect.anything(),
      })

      expect(posthog.getFeatureFlags()).toEqual({
        'feature-1': true,
        'feature-2': true,
        'json-payload': true,
        'feature-variant': 'variant',
      })

      expect(posthog.getFeatureFlagPayloads()).toEqual({
        'feature-1': {
          color: 'blue',
        },
        'json-payload': {
          a: 'payload',
        },
        'feature-variant': 5,
      })
    })
  })

  describe('page teardown', () => {
    let hidePage: () => void

    // Keeps each client's pagehide handler to itself, so clients from other tests don't send.
    const newClient = (): PostHog => {
      const addEventListener = vi.spyOn(window, 'addEventListener').mockImplementation(() => {})
      const posthog = new PostHog('TEST_API_KEY', { flushAt: 20, preloadFeatureFlags: false, persistence: 'memory' })
      const handler = addEventListener.mock.calls.find(([type]) => type === 'pagehide')?.[1] as EventListener
      addEventListener.mockRestore()
      hidePage = () => handler(new Event('pagehide'))
      return posthog
    }
    const queuedEvents = (posthog: PostHog): string[] =>
      (posthog.getPersistedProperty<any[]>(PostHogPersistedProperty.Queue) ?? []).map((item) => item.message.event)
    const batchRequests = (): { init: any; events: string[] }[] =>
      fetch.mock.calls
        .filter(([url]) => url.includes('/batch/'))
        .map(([, init]) => ({ init, events: JSON.parse(init.body).batch.map((e: any) => e.event) }))

    it('sends queued events uncompressed with keepalive before the handler returns', () => {
      const posthog = newClient()
      posthog.capture('page_close')

      hidePage()

      expect(batchRequests()).toEqual([
        {
          init: expect.objectContaining({ keepalive: true, headers: { 'Content-Type': 'application/json' } }),
          events: ['page_close'],
        },
      ])
      expect(fetch.mock.calls[0][0]).toEqual('https://us.i.posthog.com/batch/')
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ api_key: 'TEST_API_KEY' })
      expect(queuedEvents(posthog)).toEqual([])
    })

    it('does not wait behind a flush in flight', async () => {
      const posthog = newClient()
      fetch.mockReturnValueOnce(new Promise(() => {}))
      posthog.capture('earlier')
      void posthog.flush()
      await waitForPromises()
      posthog.capture('page_close')
      fetch.mockClear()

      hidePage()

      expect(batchRequests().map((r) => r.events)).toEqual([['earlier', 'page_close']])
    })

    it('keeps events past the keepalive budget queued', () => {
      const posthog = newClient()
      for (let i = 0; i < 4; i++) {
        posthog.capture(`event-${i}`, { padding: 'x'.repeat(20_000) })
      }

      hidePage()

      expect(batchRequests().map((r) => r.events)).toEqual([['event-0', 'event-1']])
      expect(new TextEncoder().encode(batchRequests()[0].init.body).length).toBeLessThanOrEqual(64 * 1024 * 0.8)
      expect(queuedEvents(posthog)).toEqual(['event-2', 'event-3'])
    })

    it('puts events back at the front of the queue when the request fails and the page stays alive', async () => {
      const posthog = newClient()
      fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      posthog.capture('page_close')

      hidePage()
      posthog.capture('after_restore')
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual(['page_close', 'after_restore'])
    })

    it('keeps events queued when the browser is offline', () => {
      const posthog = newClient()
      const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
      posthog.capture('page_close')

      hidePage()

      onLine.mockRestore()
      expect(batchRequests()).toEqual([])
      expect(queuedEvents(posthog)).toEqual(['page_close'])
    })

    it('emits flush with the sent events and contains errors thrown by flush listeners', async () => {
      const posthog = newClient()
      const unhandled = vi.fn()
      process.on('unhandledRejection', unhandled)
      const onFlush = vi.fn(() => {
        throw new Error('listener bug')
      })
      posthog.on('flush', onFlush)
      posthog.capture('page_close')

      hidePage()
      await waitForPromises()

      process.off('unhandledRejection', unhandled)
      expect(onFlush).toHaveBeenCalledWith([expect.objectContaining({ event: 'page_close' })])
      expect(unhandled).not.toHaveBeenCalled()
    })

    it('still sends when saving the shortened queue throws', () => {
      const posthog = newClient()
      posthog.capture('page_close')
      vi.spyOn(posthog, 'setPersistedProperty').mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })

      hidePage()

      expect(batchRequests().map((r) => r.events)).toEqual([['page_close']])
    })

    it('constructs where window has no addEventListener', () => {
      const addEventListener = window.addEventListener
      ;(window as any).addEventListener = undefined
      try {
        expect(() => new PostHog('TEST_API_KEY', { preloadFeatureFlags: false, persistence: 'memory' })).not.toThrow()
      } finally {
        window.addEventListener = addEventListener
      }
    })
  })

  describe('History API tracking', () => {
    const originalPushState = window.history.pushState
    const originalReplaceState = window.history.replaceState
    let setPathname: (pathname: string) => void

    beforeEach(() => {
      const mockLocation = {
        pathname: '/initial-path',
      }

      Object.defineProperty(window, 'location', {
        value: mockLocation,
        writable: true,
      })

      setPathname = (pathname: string) => {
        mockLocation.pathname = pathname
      }
    })

    // Reset history methods after each test
    afterEach(() => {
      window.history.pushState = originalPushState
      window.history.replaceState = originalReplaceState

      const popstateHandler = (): void => {}
      window.addEventListener('popstate', popstateHandler)
      window.removeEventListener('popstate', popstateHandler)
    })

    it('should not patch history methods when captureHistoryEvents is disabled', () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: false,
      })

      expect(window.history.pushState).toBe(originalPushState)
      expect(window.history.replaceState).toBe(originalReplaceState)
    })

    it('should patch history methods when captureHistoryEvents is enabled', () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
      })

      expect(window.history.pushState).not.toBe(originalPushState)
      expect(window.history.replaceState).not.toBe(originalReplaceState)
    })

    it('should capture pageview events on pushState when pathname changes', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')

      // Change pathname
      setPathname('/test-page')
      window.history.pushState({}, '', '/test-page')

      expect(captureSpy).toHaveBeenCalledWith(
        '$pageview',
        expect.objectContaining({
          navigation_type: 'pushState',
        })
      )
    })

    it('should not capture pageview events on pushState when pathname does not change', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')
      captureSpy.mockClear()

      // Don't change pathname
      window.history.pushState({}, '', '/initial-path')

      expect(captureSpy).not.toHaveBeenCalled()
    })

    it('should capture pageview events on replaceState when pathname changes', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')

      // Change pathname
      setPathname('/replaced-page')
      window.history.replaceState({}, '', '/replaced-page')

      expect(captureSpy).toHaveBeenCalledWith(
        '$pageview',
        expect.objectContaining({
          navigation_type: 'replaceState',
        })
      )
    })

    it('should not capture pageview events on replaceState when pathname does not change', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')
      captureSpy.mockClear()

      // Don't change pathname
      window.history.replaceState({}, '', '/initial-path')

      expect(captureSpy).not.toHaveBeenCalled()
    })

    it('should capture pageview events on popstate when pathname changes', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')

      // Change pathname
      setPathname('/popstate-page')
      window.dispatchEvent(new Event('popstate'))

      expect(captureSpy).toHaveBeenCalledWith(
        '$pageview',
        expect.objectContaining({
          navigation_type: 'popstate',
        })
      )
    })

    it('should not capture pageview events on popstate when pathname does not change', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const captureSpy = vi.spyOn(posthog, 'capture')
      captureSpy.mockClear()

      // Don't change pathname
      window.dispatchEvent(new Event('popstate'))

      expect(captureSpy).not.toHaveBeenCalled()
    })

    it('should include navigation properties in capture call and rely on getCommonEventProperties', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        captureHistoryEvents: true,
        flushAt: 1,
      })

      const commonEventProps = { $lib: 'posthog-js-lite', $lib_version: '1.0.0' }
      const getCommonEventPropertiesSpy = vi
        .spyOn(posthog, 'getCommonEventProperties')
        .mockImplementation(() => commonEventProps)

      const coreCaptureMethod = vi.spyOn(PostHog.prototype, 'capture')

      // Change pathname
      setPathname('/captured-page')
      window.history.pushState({}, '', '/captured-page')

      // Will use a mock here for now and rely on the implementation since the tests setup is very simple at the moment
      expect(getCommonEventPropertiesSpy).toHaveBeenCalled()

      const captureCall = coreCaptureMethod.mock.calls.find(
        (call) => call[0] === '$pageview' && call[1] && call[1].navigation_type === 'pushState'
      )

      expect(captureCall).toBeDefined()

      const navigationProperties = {
        navigation_type: 'pushState',
      }

      if (captureCall) {
        expect(captureCall[1]).toMatchObject(navigationProperties)
      }
    })
  })

  describe('disableRemoteFeatureFlags (inherited from PostHogCore)', () => {
    it('does not fetch flags on init and reads back updateFlags values', async () => {
      const posthog = new PostHog('TEST_API_KEY', {
        flushAt: 1,
        disableRemoteFeatureFlags: true,
      })
      await waitForPromises()

      // The web constructor calls reloadFeatureFlags() on init; the option must make it a no-op.
      const flagsCalls = fetch.mock.calls.filter((call) => String(call[0]).includes('flags'))
      expect(flagsCalls).toHaveLength(0)

      posthog.updateFlags({ 'local-flag': true, 'local-variant': 'variant-a' }, { 'local-flag': { color: 'blue' } })

      expect(posthog.getFeatureFlag('local-flag')).toEqual(true)
      expect(posthog.getFeatureFlag('local-variant')).toEqual('variant-a')
      expect(posthog.getFeatureFlagPayload('local-flag')).toEqual({ color: 'blue' })
    })
  })
})
