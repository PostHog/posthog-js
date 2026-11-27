/** @vitest-environment jsdom */
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { InAppMessages } from '../src/in-app-messages/InAppMessages'
import { PostHogInAppMessages } from '../src/in-app-messages/components/PostHogInAppMessages'
import { PostHogInAppSlot } from '../src/in-app-messages/components/PostHogInAppSlot'
import { PostHogInAppInbox } from '../src/in-app-messages/components/PostHogInAppInbox'
import { useInAppMessages } from '../src/in-app-messages/hooks'
import { parseInAppBodyHtml, resolveTheme } from '../src/in-app-messages/utils'
import type { InAppMessage } from '../src/in-app-messages/types'

vi.mock('react-native', async () => {
  const R = await vi.importActual<typeof import('react')>('react')
  // Styles are kept as JSON so a test can check layout the way the app would draw it.
  const Box = R.forwardRef(({ children, testID, onPress, accessibilityLabel, style }: any, ref: any) =>
    R.createElement(
      'div',
      {
        ref,
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        'data-style': JSON.stringify([style].flat(Infinity).filter(Boolean)),
        onClick: onPress,
      },
      children
    )
  )
  return {
    View: Box,
    Text: Box,
    TouchableOpacity: Box,
    Pressable: Box,
    ScrollView: Box,
    Modal: Box,
    Image: ({ source }: any) => R.createElement('img', { src: source?.uri }),
    Animated: { View: Box, Value: class {}, timing: () => ({ start: () => undefined }) },
    StyleSheet: { create: (s: any) => s },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
    Linking: { openURL: vi.fn(() => Promise.resolve()) },
    useColorScheme: () => 'light',
    useWindowDimensions: () => ({ width: 375, height: 800 }),
  }
})
vi.mock('../src/optional/OptionalReactNativeSafeArea', () => ({
  useOptionalSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))

const message = (id: string, overrides: Partial<InAppMessage> = {}): InAppMessage => ({
  id,
  created_at: '2026-01-01T00:00:00Z',
  shown_at: null,
  read_at: null,
  clicked_at: null,
  format: 'modal',
  pages: [{ title: `Title ${id}`, body: '<p>Hello <strong>there</strong></p>' }],
  attribution: { workflow_id: 'wf-1', action_id: 'act-1', invocation_id: 'inv-1', parent_run_id: 'run-1' },
  ...overrides,
})

const setup = async (messages: InAppMessage[]): Promise<{ manager: InAppMessages; client: any; capture: any }> => {
  const capture = vi.fn()
  const logger: any = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn() }
  const manager = new InAppMessages(
    {
      projectToken: 'phc_test_token',
      host: 'https://ph.example.com',
      optedOut: false,
      isDisabled: false,
      getDistinctId: () => 'user-1',
      capture,
      fetch: vi.fn(async (url: string) => ({
        status: 200,
        json: async () => (url.endsWith('/events/') ? { first: true } : { messages }),
        text: async () => '',
      })),
      on: () => () => undefined,
      getPersistedProperty: () => undefined,
      setPersistedProperty: vi.fn(),
    },
    { disabled: false, getScreenName: () => undefined, getHeaders: () => ({}), logger }
  )
  manager._initialize(false)
  manager._onRemoteConfig(true)
  await act(async () => {
    await manager.reload()
  })
  return { manager, client: { inAppMessages: manager }, capture }
}

const capturedEvents = (capture: any): string[] =>
  capture.mock.calls.map(([event, props]: any[]) => `${event}:${props.$in_app_message_id}`)

afterEach(() => cleanup())

describe('PostHogInAppMessages', () => {
  it('draws the newest popup, marks it shown, and moves on when it closes', async () => {
    const { client, capture } = await setup([
      message('older', { created_at: '2026-01-01T00:00:00Z' }),
      message('newer', { created_at: '2026-02-01T00:00:00Z', dismissible: true }),
    ])
    render(<PostHogInAppMessages client={client} />)
    expect(screen.getByText('Title newer')).toBeTruthy()
    expect(screen.queryByText('Title older')).toBeNull()
    expect(capturedEvents(capture)).toEqual(['$in_app_message_shown:newer'])

    act(() => fireEvent.click(screen.getByTestId('ph-in-app-close')))
    expect(screen.queryByText('Title newer')).toBeNull()
    expect(screen.getByText('Title older')).toBeTruthy()
    expect(capturedEvents(capture)).toEqual([
      '$in_app_message_shown:newer',
      '$in_app_message_dismissed:newer',
      '$in_app_message_shown:older',
    ])
  })

  it('draws a popup only once when two renderers are mounted', async () => {
    const { client } = await setup([message('m1')])
    render(
      <>
        <PostHogInAppMessages client={client} />
        <PostHogInAppMessages client={client} />
      </>
    )
    expect(screen.getAllByText('Title m1')).toHaveLength(1)
  })

  it('hides the close button for a message that is not dismissible', async () => {
    const { client } = await setup([message('m1', { dismissible: false })])
    render(<PostHogInAppMessages client={client} />)
    expect(screen.getByText('Title m1')).toBeTruthy()
    expect(screen.queryByTestId('ph-in-app-close')).toBeNull()
  })

  it.each([
    [undefined, 'stretched'],
    ['right', 'flex-end'],
  ] as const)('lays out buttons for button_alignment %s', async (alignment, expected) => {
    const buttons = [{ id: 'ok', label: 'OK', action: 'dismiss' as const }]
    const { client } = await setup([message('m1', { button_alignment: alignment, pages: [{ title: 'T', buttons }] })])
    render(<PostHogInAppMessages client={client} />)
    const row = screen.getByTestId('ph-in-app-button-ok').parentElement!
    const buttonStyle = screen.getByTestId('ph-in-app-button-ok').getAttribute('data-style')!
    if (expected === 'stretched') {
      expect(row.getAttribute('data-style')).not.toContain('justifyContent')
      expect(buttonStyle).not.toContain('"flexGrow":0')
    } else {
      expect(row.getAttribute('data-style')).toContain(`"justifyContent":"${expected}"`)
      expect(buttonStyle).toContain('"flexGrow":0')
    }
  })

  it('draws every page of a carousel with a dot per page', async () => {
    const pages = [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }]
    const { client } = await setup([message('m1', { format: 'bottom_sheet', pages })])
    render(<PostHogInAppMessages client={client} />)
    expect(screen.getByText('Two')).toBeTruthy()
    expect(screen.getByLabelText('Page 3 of 3')).toBeTruthy()
  })
})

describe('PostHogInAppSlot', () => {
  it('draws the newest inline message for its slot until it is dismissed', async () => {
    const { client, capture } = await setup([
      message('popup'),
      message('other-slot', { format: 'inline', slot_id: 'settings' }),
      message('old-inline', { format: 'inline', slot_id: 'home_top', created_at: '2026-01-01T00:00:00Z' }),
      message('new-inline', { format: 'inline', slot_id: 'home_top', created_at: '2026-02-01T00:00:00Z' }),
    ])
    render(<PostHogInAppSlot id="home_top" client={client} />)
    expect(screen.getByText('Title new-inline')).toBeTruthy()
    expect(capturedEvents(capture)).toEqual(['$in_app_message_shown:new-inline'])

    act(() => fireEvent.click(screen.getByTestId('ph-in-app-close')))
    expect(screen.getByText('Title old-inline')).toBeTruthy()
  })
})

describe('useInAppMessages and PostHogInAppInbox', () => {
  it('lists inbox messages and marks one read when tapped', async () => {
    const { client, capture, manager } = await setup([
      message('popup-only'),
      message('both', { placement: 'both', created_at: '2026-02-01T00:00:00Z' }),
      message('inbox', { placement: 'inbox', created_at: '2026-01-01T00:00:00Z', read_at: '2026-01-02T00:00:00Z' }),
    ])
    let hook: ReturnType<typeof useInAppMessages> | undefined
    const Probe = (): null => {
      hook = useInAppMessages(client)
      return null
    }
    render(
      <>
        <Probe />
        <PostHogInAppInbox client={client} />
      </>
    )
    expect(hook?.messages).toHaveLength(3)
    expect(hook?.inboxMessages.map((m) => m.id)).toEqual(['both', 'inbox'])
    expect(hook?.unreadCount).toBe(1)

    act(() => fireEvent.click(screen.getByTestId('ph-in-app-inbox-both')))
    expect(hook?.unreadCount).toBe(0)
    expect(capturedEvents(capture)).toContain('$in_app_message_read:both')
    expect(manager.getMessages().find((m) => m.id === 'both')?.read_at).toEqual(expect.any(String))
  })
})

describe('in-app message utils', () => {
  it('uses the shared palettes and lets the theme override them', () => {
    expect(resolveTheme({ color_scheme: 'auto' }, 'dark').colors).toEqual({
      background: '#1f2024',
      text: '#f3f4f6',
      button_background: '#f3f4f6',
      button_text: '#151515',
    })
    expect(resolveTheme({ light: { background: '#fafafa' }, corner_radius: 0 }, 'dark')).toMatchObject({
      scheme: 'light',
      colors: { background: '#fafafa', text: '#151515' },
      cornerRadius: 0,
    })
  })

  it('reads bold, italic, http links and lines from body HTML, and the text of other tags', () => {
    expect(
      parseInAppBodyHtml(
        '<p><strong>Hi</strong> <em>you</em> see <a href="https://example.com">docs</a> and <a href="javascript:alert(1)">x</a></p><p><u>new</u> &amp; more</p>'
      )
    ).toEqual([
      [
        { text: 'Hi', bold: true },
        { text: ' ' },
        { text: 'you', italic: true },
        { text: ' see ' },
        { text: 'docs', href: 'https://example.com' },
        { text: ' and x' },
      ],
      [{ text: 'new & more' }],
    ])
  })
})
