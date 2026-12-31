/**
 * @vitest-environment jsdom
 */

import { waitForPromises } from '@posthog/core/testing'
import { PostHogPersistedProperty } from '@posthog/core'
import { PostHog } from '../src'
import type { PostHogOptions } from '../src/types'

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
    let showPage: () => void
    let setVisibility: (state: DocumentVisibilityState) => void
    let visibilityState: ReturnType<typeof vi.spyOn> | undefined

    afterEach(() => {
      visibilityState?.mockRestore()
      visibilityState = undefined
    })

    // Keeps each client's lifecycle handlers to itself, so clients from other tests don't send.
    const newClient = (options: PostHogOptions = { persistence: 'memory' }): PostHog => {
      const addEventListener = vi.spyOn(window, 'addEventListener').mockImplementation(() => {})
      const posthog = new PostHog('TEST_API_KEY', { flushAt: 20, preloadFeatureFlags: false, ...options })
      const handler = (type: string): EventListener =>
        addEventListener.mock.calls.find(([t]) => t === type)?.[1] as EventListener
      const [onPageHide, onPageShow, onVisibilityChange] = [
        handler('pagehide'),
        handler('pageshow'),
        handler('visibilitychange'),
      ]
      addEventListener.mockRestore()
      hidePage = () => onPageHide(new Event('pagehide'))
      showPage = () => onPageShow(new Event('pageshow'))
      setVisibility = (state) => {
        visibilityState ??= vi.spyOn(document, 'visibilityState', 'get')
        visibilityState.mockReturnValue(state)
        onVisibilityChange?.(new Event('visibilitychange'))
      }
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

    it('hands events to fetch before returning from an explicit unload flush while visible', async () => {
      const posthog = newClient({ persistence: 'memory', disableCompression: true })
      setVisibility('visible')
      let finishFirstRequest!: () => void
      fetch.mockReturnValueOnce(
        new Promise((resolve) => {
          finishFirstRequest = () => resolve({ status: 200 })
        })
      )
      posthog.capture('earlier')
      const ordinaryFlush = posthog.flush()
      try {
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
        posthog.capture('reload_requested')

        const unloadFlush = posthog.flush({ unload: true })

        expect(batchRequests()[1]).toEqual({
          init: expect.objectContaining({ keepalive: true, headers: { 'Content-Type': 'application/json' } }),
          events: ['earlier', 'reload_requested'],
        })
        await unloadFlush
        hidePage()
        expect(fetch).toHaveBeenCalledTimes(2)
      } finally {
        finishFirstRequest()
        await ordinaryFlush
      }

      showPage()
      posthog.capture('continued')
      await posthog.flush({ unload: false })
      expect(batchRequests()[2].events).toEqual(['continued'])
      expect(batchRequests()[2].init.keepalive).toBeUndefined()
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

    it('sends events captured and flushed after pagehide the same way, until pageshow', async () => {
      const posthog = newClient({ persistence: 'memory', disableCompression: true })
      hidePage()
      posthog.capture('late')

      await posthog.flush()

      expect(batchRequests()).toEqual([{ init: expect.objectContaining({ keepalive: true }), events: ['late'] }])

      showPage()
      posthog.capture('after_return')
      await posthog.flush()

      expect(batchRequests()[1].events).toEqual(['after_return'])
      expect(batchRequests()[1].init.keepalive).toBeUndefined()
    })

    it.each([408, 429, 503])('puts events back and releases the response after HTTP %i', async (status) => {
      const posthog = newClient()
      const cancel = vi.fn(() => Promise.resolve())
      fetch.mockResolvedValueOnce({ status, body: { cancel } })
      posthog.capture('page_close')

      hidePage()
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual(['page_close'])
      expect(cancel).toHaveBeenCalled()
    })

    it('drops events after HTTP 400 without putting them back', async () => {
      const posthog = newClient()
      fetch.mockResolvedValueOnce({ status: 400 })
      posthog.capture('page_close')

      hidePage()
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual([])
    })

    it('puts back one copy of an event the queue already holds again', async () => {
      const posthog = newClient()
      fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      posthog.capture('page_close')
      const queue = posthog.getPersistedProperty<any[]>(PostHogPersistedProperty.Queue)!

      hidePage()
      posthog.setPersistedProperty(PostHogPersistedProperty.Queue, queue)
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual(['page_close'])
    })

    it('keeps the restored queue within maxQueueSize', async () => {
      const posthog = newClient({ persistence: 'memory', flushAt: 3, maxQueueSize: 3 })
      fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      posthog.capture('page_close_1')
      posthog.capture('page_close_2')

      hidePage()
      posthog.capture('after_1')
      posthog.capture('after_2')
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual(['page_close_2', 'after_1', 'after_2'])
    })

    it('sends events this tab cached but storage did not keep', () => {
      const posthog = newClient({ persistence: 'localStorage', persistence_name: 'unload-dropped' })
      posthog.capture('stored')
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {})
      posthog.capture('page_close')

      hidePage()

      setItem.mockRestore()
      expect(batchRequests().map((r) => r.events)).toEqual([['stored', 'page_close']])
    })

    it('keeps changes another tab saved after this tab cached the shared state', () => {
      const posthog = newClient({ persistence: 'localStorage', persistence_name: 'unload-tabs' })
      posthog.capture('page_close')
      const stored = JSON.parse(localStorage.getItem('ph_unload-tabs')!)
      localStorage.setItem('ph_unload-tabs', JSON.stringify({ ...stored, [PostHogPersistedProperty.OptedOut]: true }))

      hidePage()

      expect(JSON.parse(localStorage.getItem('ph_unload-tabs')!)[PostHogPersistedProperty.OptedOut]).toBe(true)
    })

    it('sends queued events uncompressed with keepalive when the page goes hidden', () => {
      const posthog = newClient()
      posthog.capture('tab_switch')

      setVisibility('hidden')

      expect(batchRequests()).toEqual([
        {
          init: expect.objectContaining({ keepalive: true, headers: { 'Content-Type': 'application/json' } }),
          events: ['tab_switch'],
        },
      ])
      expect(queuedEvents(posthog)).toEqual([])
    })

    it('sends nothing when the page becomes visible', () => {
      const posthog = newClient()
      posthog.capture('tab_return')

      setVisibility('visible')

      expect(batchRequests()).toEqual([])
      expect(queuedEvents(posthog)).toEqual(['tab_return'])
    })

    it('puts events back when the request sent on hide fails, and sends them with the next flush', async () => {
      const posthog = newClient({ persistence: 'memory', disableCompression: true })
      fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
      posthog.capture('tab_switch')

      setVisibility('hidden')
      await waitForPromises()

      expect(queuedEvents(posthog)).toEqual(['tab_switch'])

      setVisibility('visible')
      await posthog.flush()

      expect(batchRequests().map((r) => r.events)).toEqual([['tab_switch'], ['tab_switch']])
      expect(batchRequests()[1].init.keepalive).toBeUndefined()
      expect(queuedEvents(posthog)).toEqual([])
    })

    it('sends events flushed while the page is hidden the same way, until it is visible again', async () => {
      const posthog = newClient({ persistence: 'memory', disableCompression: true })
      setVisibility('hidden')
      posthog.capture('captured_while_hidden')

      void posthog.flush()

      expect(batchRequests()).toEqual([
        { init: expect.objectContaining({ keepalive: true }), events: ['captured_while_hidden'] },
      ])

      setVisibility('visible')
      posthog.capture('after_return')
      await posthog.flush()

      expect(batchRequests()[1].events).toEqual(['after_return'])
      expect(batchRequests()[1].init.keepalive).toBeUndefined()
    })

    it('keeps flushing on the interval after an interval flush while the page was hidden', async () => {
      const posthog = newClient({ persistence: 'memory', disableCompression: true, flushInterval: 10 })
      setVisibility('hidden')
      posthog.capture('while_hidden')
      await vi.waitFor(() => expect(batchRequests().map((r) => r.events)).toEqual([['while_hidden']]))

      setVisibility('visible')
      posthog.capture('after_return')

      await vi.waitFor(() => expect(batchRequests().map((r) => r.events)).toEqual([['while_hidden'], ['after_return']]))
    })

    it('sends the queue once when the page goes hidden and then unloads', () => {
      const posthog = newClient()
      posthog.capture('page_close')

      setVisibility('hidden')
      hidePage()

      expect(batchRequests().map((r) => r.events)).toEqual([['page_close']])
    })

    it('stops listening for page lifecycle events after shutdown', async () => {
      const posthog = newClient()
      const removeEventListener = vi.spyOn(window, 'removeEventListener')

      await posthog.shutdown()

      expect(removeEventListener.mock.calls.map(([type]) => type)).toEqual(['pagehide', 'pageshow', 'visibilitychange'])
      removeEventListener.mockRestore()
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
