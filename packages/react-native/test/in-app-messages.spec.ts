import { AppState, Linking } from 'react-native'
import { PostHog, PostHogCustomStorage } from '../src'
import type { InAppMessage } from '../src/in-app-messages/types'
import { waitForExpect } from './test-utils'

const HOST = 'https://ph.example.com'

const message = (id: string, overrides: Partial<InAppMessage> = {}): InAppMessage => ({
  id,
  created_at: '2026-01-01T00:00:00Z',
  expires_at: null,
  shown_at: null,
  read_at: null,
  clicked_at: null,
  format: 'modal',
  pages: [{ title: `Title ${id}`, buttons: [{ id: 'go', label: 'Go', action: 'url', url: 'https://example.com/go' }] }],
  attribution: { workflow_id: 'wf-1', action_id: 'act-1', invocation_id: 'inv-1', parent_run_id: 'run-1' },
  ...overrides,
})

type Route = { status?: number; json: unknown }

const memoryStorage = (): PostHogCustomStorage & { items: Map<string, string> } => {
  const items = new Map<string, string>()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) }
}

describe('in-app messages', () => {
  let posthog: PostHog
  let routes: { config: unknown; messages: Route; events: Route }
  let fetchMock: ReturnType<typeof vi.fn>

  const bodiesFor = (path: string): any[] =>
    fetchMock.mock.calls.filter(([url]) => String(url) === `${HOST}${path}`).map(([, init]) => JSON.parse(init.body))

  const create = async (options: Record<string, unknown> = {}): Promise<PostHog> => {
    posthog = new PostHog('phc_test_token', {
      host: HOST,
      flushInterval: 0,
      captureAppLifecycleEvents: false,
      preloadFeatureFlags: false,
      persistence: 'memory',
      ...options,
    })
    await posthog.ready()
    return posthog
  }

  beforeEach(() => {
    vi.useRealTimers()
    routes = {
      config: { inAppMessages: true, hasFeatureFlags: false },
      messages: { json: { messages: [] } },
      events: { json: { first: true } },
    }
    fetchMock = vi.fn(async (url: string) => {
      const route = url.includes('/api/in_app_messages/events/')
        ? routes.events
        : url.includes('/api/in_app_messages/')
          ? routes.messages
          : { json: url.includes('/config') ? routes.config : { status: 'ok' } }
      return { status: route.status ?? 200, json: () => Promise.resolve(route.json), text: () => Promise.resolve('') }
    })
    ;(globalThis as any).window.fetch = fetchMock
    ;(AppState as any).addEventListener = vi.fn(() => ({ remove: vi.fn() }))
    ;(Linking as any).openURL = vi.fn(() => Promise.resolve())
  })

  afterEach(async () => {
    await posthog?.shutdown()
  })

  it('fetches with a text/plain POST once remote config enables it', async () => {
    routes.messages = { json: { messages: [message('m1')] } }
    await create({ inAppMessagesIdentityToken: 'signed-token' })

    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages().map((m) => m.id)).toEqual(['m1']))
    const call = fetchMock.mock.calls.find(([url]) => String(url) === `${HOST}/api/in_app_messages/`)
    expect(call[1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({ 'Content-Type': 'text/plain' }),
    })
    expect(JSON.parse(call[1].body)).toEqual({
      token: 'phc_test_token',
      distinct_id: posthog.getDistinctId(),
      identity_token: 'signed-token',
    })
  })

  it.each([
    ['remote config is off', { config: { inAppMessages: false, hasFeatureFlags: false } }, {}],
    ['the app disabled it', {}, { disableInAppMessages: true }],
  ])('does nothing when %s', async (_, routeOverrides, options) => {
    Object.assign(routes, routeOverrides)
    await create(options)
    await posthog.reloadRemoteConfigAsync()
    expect(await posthog.inAppMessages.reload()).toEqual([])
    expect(bodiesFor('/api/in_app_messages/')).toEqual([])
  })

  it('stops after identity_required until a token is set', async () => {
    await create()
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1))
    routes.messages = { json: { messages: [], identity_required: true } }
    const warn = vi.spyOn((posthog.inAppMessages as any)._config.logger, 'warn')
    await posthog.inAppMessages.reload()

    // Automatic fetches stop; an explicit reload() retries and does not warn a second time.
    ;(posthog.inAppMessages as any)._lastScreenFetchAt = 0
    await posthog.screen('Home')
    expect(bodiesFor('/api/in_app_messages/')).toHaveLength(2)
    await posthog.inAppMessages.reload()
    expect(bodiesFor('/api/in_app_messages/')).toHaveLength(3)
    expect(warn.mock.calls.filter((args) => String(args[0]).includes('identity token'))).toHaveLength(1)

    routes.messages = { json: { messages: [message('m1')] } }
    posthog.inAppMessages.setIdentityToken('later-token')
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
    expect(bodiesFor('/api/in_app_messages/').pop().identity_token).toBe('later-token')
  })

  it('dedupes fetches in flight', async () => {
    await create()
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1))
    const first = posthog.inAppMessages.reload()
    const second = posthog.inAppMessages.reload()
    await Promise.all([first, second])
    expect(bodiesFor('/api/in_app_messages/')).toHaveLength(2)
  })

  it('captures events and posts the matching server event', async () => {
    routes.messages = { json: { messages: [message('m1')] } }
    await create()
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
    const capture = vi.spyOn(posthog, 'capture')

    posthog.inAppMessages.markShown('m1')
    posthog.inAppMessages.markClicked('m1', 'go')
    posthog.inAppMessages.markRead('m1')
    posthog.inAppMessages.dismiss('m1')

    const attribution = {
      $in_app_message_id: 'm1',
      $in_app_message_format: 'modal',
      $in_app_workflow_id: 'wf-1',
      $in_app_action_id: 'act-1',
      $in_app_invocation_id: 'inv-1',
      $in_app_parent_run_id: 'run-1',
    }
    expect(capture.mock.calls).toEqual([
      ['$in_app_message_shown', attribution],
      ['$in_app_message_clicked', { ...attribution, $in_app_button_id: 'go', $in_app_button_action: 'url' }],
      ['$in_app_message_read', attribution],
      ['$in_app_message_dismissed', attribution],
    ])
    const distinctId = posthog.getDistinctId()
    expect(bodiesFor('/api/in_app_messages/events/')).toEqual(
      ['shown', 'clicked', 'read', 'dismissed'].map((event) => ({
        token: 'phc_test_token',
        distinct_id: distinctId,
        message_id: 'm1',
        event,
      }))
    )
    expect(posthog.inAppMessages.getMessages()[0]).toMatchObject({
      shown_at: expect.any(String),
      clicked_at: expect.any(String),
      read_at: expect.any(String),
    })
  })

  it('drops a message the server no longer has', async () => {
    routes.messages = { json: { messages: [message('m1'), message('m2')] } }
    await create()
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(2))
    routes.events = { status: 404, json: {} }
    posthog.inAppMessages.markRead('m1')
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages().map((m) => m.id)).toEqual(['m2']))
  })

  it('refetches on a new screen and when the distinct id changes', async () => {
    await create()
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1))

    // A screen right after a fetch is spaced out; a later one fetches.
    await posthog.screen('Home')
    expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1)
    ;(posthog.inAppMessages as any)._lastScreenFetchAt = 0
    await posthog.screen('Settings')
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(2))

    posthog.identify('user-42')
    await waitForExpect(200, () =>
      expect(bodiesFor('/api/in_app_messages/').map((body) => body.distinct_id)).toContain('user-42')
    )
  })

  it('refetches when the app returns after more than a minute in the background', async () => {
    await create()
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1))
    const listener = (AppState.addEventListener as any).mock.calls.map((call: any[]) => call[1]).pop()
    const now = Date.now()
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now)
    listener('background')
    dateNow.mockReturnValue(now + 30_000)
    listener('active')
    expect(bodiesFor('/api/in_app_messages/')).toHaveLength(1)
    listener('background')
    dateNow.mockReturnValue(now + 30_000 + 61_000)
    listener('active')
    dateNow.mockRestore()
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(2))
  })

  it('shows the cached inbox on the next launch before the network answers', async () => {
    const storage = memoryStorage()
    routes.messages = { json: { messages: [message('m1')] } }
    await create({ persistence: 'file', customStorage: storage })
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
    posthog.inAppMessages.dismiss('m1')
    await posthog.shutdown()

    // Next launch, offline.
    fetchMock.mockImplementation(() => new Promise(() => undefined))
    await create({ persistence: 'file', customStorage: storage })
    expect(posthog.inAppMessages.getMessages().map((m) => m.id)).toEqual(['m1'])
    // The dismissed message never pops up again on this device.
    const token = {}
    posthog.inAppMessages._attachRenderer(token)
    expect(posthog.inAppMessages._getState().active).toBeNull()
  })

  it('forgets the inbox on reset', async () => {
    routes.messages = { json: { messages: [message('m1')] } }
    await create()
    await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
    routes.messages = { json: { messages: [] } }
    posthog.reset()
    expect(posthog.inAppMessages.getMessages()).toEqual([])
    await waitForExpect(200, () => expect(bodiesFor('/api/in_app_messages/')).toHaveLength(2))
  })

  describe('popups', () => {
    const renderer = {}

    it('shows one popup at a time, newest first, and queues the rest', async () => {
      routes.messages = {
        json: {
          messages: [
            message('older', { created_at: '2026-01-01T00:00:00Z' }),
            message('newer', { created_at: '2026-02-01T00:00:00Z' }),
            message('inbox-only', { created_at: '2026-03-01T00:00:00Z', placement: 'inbox' }),
            message('already-shown', { created_at: '2026-03-01T00:00:00Z', shown_at: '2026-03-02T00:00:00Z' }),
            message('expired', { created_at: '2026-03-01T00:00:00Z', expires_at: '2000-01-01T00:00:00Z' }),
            message('web-only', { created_at: '2026-03-01T00:00:00Z', display: { trigger: 'url', url: '/pricing' } }),
            message('inline', { created_at: '2026-03-01T00:00:00Z', format: 'inline', slot_id: 'home_top' }),
          ],
        },
      }
      await create()
      const manager = posthog.inAppMessages
      manager._attachRenderer(renderer)
      await waitForExpect(200, () => expect(manager._getState().active?.id).toBe('newer'))

      manager._onPresented('newer')
      manager.dismiss('newer')
      expect(manager._getState().active?.id).toBe('older')

      // A button press closes the popup and opens its link.
      manager._onPresented('older')
      manager._onButtonPress(manager._getState().active!, {
        id: 'go',
        label: 'Go',
        action: 'url',
        url: 'https://example.com/go',
      })
      expect(manager._getState().active).toBeNull()
      expect(Linking.openURL).toHaveBeenCalledWith('https://example.com/go')
      expect(
        bodiesFor('/api/in_app_messages/events/')
          .filter((b) => b.message_id === 'older')
          .map((b) => b.event)
      ).toEqual(['shown', 'clicked', 'dismissed'])
    })

    it('waits for a matching screen and for delay_seconds', async () => {
      routes.messages = {
        json: {
          messages: [
            message('checkout', { display: { trigger: 'screen', screen_name: 'Checkout', delay_seconds: 2 } }),
          ],
        },
      }
      await create()
      const manager = posthog.inAppMessages
      manager._attachRenderer(renderer)
      await waitForExpect(200, () => expect(manager.getMessages()).toHaveLength(1))
      expect(manager._getState().active).toBeNull()

      vi.useFakeTimers()
      await posthog.screen('Checkout')
      expect(manager._getState().active).toBeNull()
      vi.advanceTimersByTime(2000)
      expect(manager._getState().active?.id).toBe('checkout')
    })

    it('lets an onMessage callback draw the message itself', async () => {
      routes.messages = { json: { messages: [message('m1')] } }
      await create()
      const manager = posthog.inAppMessages
      const seen: string[] = []
      manager.onMessage((m) => {
        seen.push(m.id)
        return false
      })
      manager._attachRenderer(renderer)
      await waitForExpect(200, () => expect(seen).toEqual(['m1']))
      expect(manager._getState().active).toBeNull()
    })

    it.each([
      ['deep_link', 'myapp://upgrade', true],
      ['deep_link', 'javascript:alert(1)', false],
      ['url', 'myapp://upgrade', false],
    ] as const)('opens a %s button to %s: %s', async (action, url, opens) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      routes.messages = { json: { messages: [message('m1')] } }
      await create()
      await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
      posthog.inAppMessages._onButtonPress(posthog.inAppMessages.getMessages()[0], { id: 'b', label: 'B', action, url })
      expect((Linking.openURL as any).mock.calls.length).toBe(opens ? 1 : 0)
      warn.mockRestore()
    })

    it('lets onInAppMessageAction take over a link', async () => {
      const onInAppMessageAction = vi.fn(() => false)
      routes.messages = { json: { messages: [message('m1')] } }
      await create({ onInAppMessageAction })
      await waitForExpect(200, () => expect(posthog.inAppMessages.getMessages()).toHaveLength(1))
      const button = { id: 'b', label: 'B', action: 'deep_link' as const, url: 'myapp://upgrade' }
      posthog.inAppMessages._onButtonPress(posthog.inAppMessages.getMessages()[0], button)
      expect(onInAppMessageAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }), button)
      expect(Linking.openURL).not.toHaveBeenCalled()
    })
  })
})
