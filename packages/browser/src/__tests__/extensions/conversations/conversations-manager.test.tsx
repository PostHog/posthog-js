import type { Mock as VitestMock } from 'vitest'
import { ConversationsManager } from '../../../extensions/conversations/external'
import {
    ConversationsRemoteConfig,
    Message,
    SendMessageResponse,
    GetMessagesResponse,
    MarkAsReadResponse,
} from '../../../posthog-conversations-types'
import { PostHog } from '../../../posthog-core'
import '@testing-library/jest-dom'
import { act, fireEvent, screen } from '@testing-library/preact'
import Config from '../../../config'

const persistenceState = vi.hoisted(() => ({ isNewWidgetSession: false }))

// Mock the persistence layer
vi.mock('../../../extensions/conversations/external/persistence', () => {
    return {
        ConversationsPersistence: vi.fn().mockImplementation(() => {
            let storedTicketId: string | null = null
            return {
                getOrCreateWidgetSessionId: vi.fn().mockReturnValue('test-widget-session-id'),
                isNewWidgetSession: vi.fn(() => persistenceState.isNewWidgetSession),
                setWidgetSessionId: vi.fn(),
                loadTicketId: vi.fn(() => storedTicketId),
                saveTicketId: vi.fn((ticketId: string) => {
                    storedTicketId = ticketId
                }),
                clearTicketId: vi.fn(() => {
                    storedTicketId = null
                }),
                loadWidgetState: vi.fn().mockReturnValue('closed'),
                saveWidgetState: vi.fn(),
                loadUserTraits: vi.fn().mockReturnValue(null),
                saveUserTraits: vi.fn(),
                clearWidgetSessionId: vi.fn(),
                clearAll: vi.fn(() => {
                    storedTicketId = null
                }),
            }
        }),
    }
})

describe('ConversationsManager', () => {
    let manager: ConversationsManager
    let mockPosthog: PostHog
    let mockConfig: ConversationsRemoteConfig
    let mockRestoreResponse: { statusCode: number; json?: Record<string, any> }

    const mockMessages: Message[] = [
        {
            id: 'msg-1',
            content: 'Hello!',
            author_type: 'customer',
            author_name: 'Test User',
            created_at: '2023-01-01T00:00:00Z',
            is_private: false,
        },
        {
            id: 'msg-2',
            content: 'Hi there! How can I help?',
            author_type: 'AI',
            author_name: 'Support Bot',
            created_at: '2023-01-01T00:01:00Z',
            is_private: false,
        },
    ]

    const createMockSendMessageResponse = (): SendMessageResponse => ({
        ticket_id: 'ticket-123',
        message_id: 'msg-456',
        ticket_status: 'open',
        created_at: '2023-01-01T00:00:00Z',
        unread_count: 0,
    })

    const createMockGetMessagesResponse = (): GetMessagesResponse => ({
        ticket_id: 'ticket-123',
        ticket_status: 'open',
        messages: mockMessages,
        has_more: false,
        unread_count: 0,
    })

    const createMockMarkAsReadResponse = (): MarkAsReadResponse => ({
        success: true,
        unread_count: 0,
    })

    const createMockGetTicketsResponse = () => ({
        results: [],
        has_more: false,
    })

    beforeEach(() => {
        // Clear DOM and mocks
        document.body.innerHTML = ''
        localStorage.clear()
        vi.clearAllMocks()
        vi.useFakeTimers()
        window.history.replaceState({}, '', '/')
        mockRestoreResponse = {
            statusCode: 200,
            json: {
                status: 'success',
                widget_session_id: 'restored-widget-session-id',
                migrated_ticket_ids: ['ticket-restored-1'],
            },
        }

        // Mock scrollIntoView which is not implemented in JSDOM
        Element.prototype.scrollIntoView = vi.fn()

        // Setup mock config (widgetEnabled: true by default for most tests)
        mockConfig = {
            enabled: true,
            widgetEnabled: true,
            token: 'test-token',
            greetingText: 'Hello! How can we help you today?',
            placeholderText: 'Type your message...',
            color: '#007bff',
        }

        // Setup mock PostHog instance
        // Note: callbacks are called synchronously to avoid issues with Jest fake timers
        mockPosthog = {
            config: {
                token: 'test-token',
                api_host: 'https://test.posthog.com',
            },
            _send_request: vi.fn((options) => {
                // Call callback synchronously to avoid fake timer issues
                const url = options.url as string
                const method = options.method as string
                if (method === 'POST' && url.endsWith('/widget/message')) {
                    options.callback({
                        statusCode: 200,
                        json: createMockSendMessageResponse(),
                    })
                } else if (method === 'POST' && url.endsWith('/widget/restore')) {
                    options.callback(mockRestoreResponse)
                } else if (method === 'POST' && url.includes('/widget/restore/request')) {
                    options.callback({
                        statusCode: 200,
                        json: { ok: true },
                    })
                } else if (url.includes('/read') && method === 'POST') {
                    options.callback({
                        statusCode: 200,
                        json: createMockMarkAsReadResponse(),
                    })
                } else if (url.includes('/widget/messages/') && method === 'GET') {
                    options.callback({
                        statusCode: 200,
                        json: createMockGetMessagesResponse(),
                    })
                } else if (url.includes('/widget/tickets') && method === 'GET') {
                    options.callback({
                        statusCode: 200,
                        json: createMockGetTicketsResponse(),
                    })
                }
            }),
            requestRouter: {
                endpointFor: vi.fn((_type: string, path: string) => `https://test.posthog.com${path}`),
            },
            get_distinct_id: vi.fn().mockReturnValue('test-distinct-id'),
            get_property: vi.fn().mockReturnValue(undefined),
            get_session_id: vi.fn().mockReturnValue('test-session-id-123'),
            get_session_replay_url: vi.fn().mockReturnValue('https://app.posthog.com/replay/test-session?t=100'),
            persistence: {
                props: {
                    $name: 'Test User',
                    $email: 'test@example.com',
                },
                get_property: vi.fn(),
                register: vi.fn(),
                unregister: vi.fn(),
                isDisabled: vi.fn().mockReturnValue(false),
            },
            capture: vi.fn(),
            on: vi.fn().mockReturnValue(vi.fn()), // Returns unsubscribe function
            _isIdentified: vi.fn().mockReturnValue(false), // Default to anonymous user
        } as unknown as PostHog
    })

    afterEach(() => {
        vi.useRealTimers()
        if (manager) {
            manager.destroy()
        }
    })

    // Helper to flush promises (needed because widget initialization is async)
    const flushPromises = async () => {
        await act(async () => {
            await Promise.resolve()
            vi.runAllTimers()
        })
    }

    // Flush the async poll chain WITHOUT running timers. The poll loop schedules its
    // next tick only after the (floating) request promise resolves, so tests that send
    // and then advance timers in one function must drain microtasks in between.
    // vi.runAllTimers() would loop forever here because the loop reschedules itself.
    const flushMicrotasks = async () => {
        await act(async () => {
            for (let i = 0; i < 20; i++) {
                await Promise.resolve()
            }
        })
    }

    describe('initialization', () => {
        it('should initialize and render the widget when widgetEnabled is true', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            const container = document.getElementById('ph-conversations-widget-container')
            expect(container).toBeInTheDocument()
        })

        it('should NOT render the widget when widgetEnabled is false', () => {
            const configWithWidgetDisabled = {
                ...mockConfig,
                widgetEnabled: false,
            }
            manager = new ConversationsManager(configWithWidgetDisabled, mockPosthog)

            const container = document.getElementById('ph-conversations-widget-container')
            expect(container).not.toBeInTheDocument()
        })

        it('should capture $conversations_loaded event always', () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)

            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_loaded',
                expect.objectContaining({
                    hasExistingTicket: expect.any(Boolean),
                    widgetEnabled: true,
                    domainAllowed: true,
                })
            )
        })

        it('should capture $conversations_widget_loaded event when widget is rendered', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_widget_loaded',
                expect.objectContaining({
                    hasExistingTicket: expect.any(Boolean),
                    initialState: expect.any(String),
                })
            )
        })

        it('should NOT capture $conversations_widget_loaded when widgetEnabled is false', () => {
            const configWithWidgetDisabled = {
                ...mockConfig,
                widgetEnabled: false,
            }
            manager = new ConversationsManager(configWithWidgetDisabled, mockPosthog)

            // Should capture $conversations_loaded but NOT $conversations_widget_loaded
            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_loaded',
                expect.objectContaining({
                    widgetEnabled: false,
                })
            )
            expect(mockPosthog.capture).not.toHaveBeenCalledWith('$conversations_widget_loaded', expect.anything())
        })

        describe('with a widget session created on this page load', () => {
            const ticketRequests = () =>
                (mockPosthog._send_request as VitestMock).mock.calls.filter((call) =>
                    (call[0].url as string).includes('/widget/tickets')
                )

            beforeEach(() => {
                persistenceState.isNewWidgetSession = true
            })

            afterEach(() => {
                persistenceState.isNewWidgetSession = false
            })

            it('renders without requesting the ticket list', async () => {
                manager = new ConversationsManager(mockConfig, mockPosthog)
                await flushMicrotasks()

                expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
                expect(ticketRequests()).toHaveLength(0)
                expect(mockPosthog.capture).toHaveBeenCalledWith(
                    '$conversations_widget_loaded',
                    expect.objectContaining({ ticketCount: 0, initialView: 'messages' })
                )
            })

            it('requests the ticket list when an identity is set', async () => {
                mockPosthog.config.identity_distinct_id = 'user-1'
                mockPosthog.config.identity_hash = 'hash-1'

                manager = new ConversationsManager(mockConfig, mockPosthog)
                await flushMicrotasks()

                expect(ticketRequests()).toHaveLength(1)
                expect(ticketRequests()[0][0].url).toContain('identity_distinct_id=user-1')
            })

            it.each([
                {
                    name: 'the widget initializes again',
                    start: async () => {
                        manager = new ConversationsManager(mockConfig, mockPosthog)
                        await flushMicrotasks()
                        manager.hide()
                        manager.show()
                    },
                },
                {
                    name: 'the widget did not render at boot',
                    start: async () => {
                        manager = new ConversationsManager({ ...mockConfig, widgetEnabled: false }, mockPosthog)
                        await flushMicrotasks()
                        act(() => manager.show())
                    },
                },
                {
                    name: 'a restore replaced the session',
                    start: async () => {
                        mockRestoreResponse = {
                            statusCode: 200,
                            json: { status: 'success', widget_session_id: 'restored-widget-session-id' },
                        }
                        window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-new-session')
                        manager = new ConversationsManager(mockConfig, mockPosthog)
                    },
                },
            ])('requests the ticket list when $name', async ({ start }) => {
                await start()
                await flushMicrotasks()

                expect(ticketRequests()).toHaveLength(1)
            })
        })

        it('should get user traits from PostHog persistence', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            expect(mockPosthog.persistence?.props).toBeDefined()
            mockPosthog.persistence!.props.$name = 'Distinct Name'
            mockPosthog.persistence!.props.$email = 'distinct@example.com'
            await act(async () => {
                await manager.sendMessage('Traits probe')
            })
            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    data: expect.objectContaining({ traits: { name: 'Distinct Name', email: 'distinct@example.com' } }),
                })
            )
        })
    })

    describe('restore token flow', () => {
        it('should call restore endpoint when restore token exists in URL', async () => {
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-1')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    url: expect.stringContaining('/api/conversations/v1/widget/restore'),
                    data: expect.objectContaining({
                        restore_token: 'restore-token-1',
                        widget_session_id: 'test-widget-session-id',
                    }),
                })
            )
        })

        it('should apply restored ticket/session and clear restore token from URL', async () => {
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-2')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(manager.getWidgetSessionId()).toBe('restored-widget-session-id')
            expect(manager.getCurrentTicketId()).toBe('ticket-restored-1')
            expect(window.location.search).toBe('')
        })

        it('should keep local session when backend returns invalid status and clear URL', async () => {
            mockRestoreResponse = {
                statusCode: 200,
                json: { status: 'invalid' },
            }
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-3')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(manager.getWidgetSessionId()).toBe('test-widget-session-id')
            expect(window.location.search).toBe('')
        })

        it('should preserve existing local session unless backend returns replacement', async () => {
            mockRestoreResponse = {
                statusCode: 200,
                json: {
                    status: 'success',
                    migrated_ticket_ids: ['ticket-unchanged-session'],
                },
            }
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-4')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(manager.getWidgetSessionId()).toBe('test-widget-session-id')
            expect(manager.getCurrentTicketId()).toBe('ticket-unchanged-session')
        })

        it('should clear restore token from URL when restore request fails', async () => {
            mockRestoreResponse = {
                statusCode: 500,
                json: {
                    detail: 'Internal server error',
                },
            }
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-5')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(window.location.search).toBe('')
        })

        it('should clear restore token from URL when restoreFromToken is called directly', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            window.history.replaceState({}, '', '/?ph_conv_restore=manual-token')

            await act(async () => {
                await manager.restoreFromToken('manual-token')
            })

            expect(window.location.search).toBe('')
        })
    })

    describe('reset or destroy while initialization is in flight', () => {
        // Hold back the requests for one endpoint so the test can tear the manager down
        // while they are pending and answer them afterwards; every other request keeps
        // the default mock.
        const deferRequests = (matches: (url: string, method: string) => boolean) => {
            const pending: any[] = []
            const defaultImpl = (mockPosthog._send_request as VitestMock).getMockImplementation()!
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                if (matches(options.url as string, options.method as string)) {
                    pending.push(options)
                    return
                }
                defaultImpl(options)
            })
            return { pending, defaultImpl }
        }

        const ticketRequestCount = () =>
            (mockPosthog._send_request as VitestMock).mock.calls.filter((call) =>
                (call[0].url as string).includes('/widget/tickets')
            ).length

        it('does not persist, render or poll when reset() runs during the initial tickets request', async () => {
            const { pending: pendingTickets } = deferRequests(
                (url, method) => url.includes('/widget/tickets') && method === 'GET'
            )
            const openTicket = {
                id: 'ticket-stale',
                status: 'open',
                unread_count: 1,
                created_at: '2023-01-01T00:00:00Z',
                updated_at: '2023-01-01T00:00:00Z',
            }

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushMicrotasks()
            expect(pendingTickets).toHaveLength(1)

            manager.reset()
            const ticketRequestsAtReset = ticketRequestCount()

            await act(async () => {
                pendingTickets.forEach((options) =>
                    options.callback({ statusCode: 200, json: { results: [openTicket], has_more: false } })
                )
            })
            await flushMicrotasks()
            await act(async () => {
                vi.advanceTimersByTime(60_000)
            })
            await flushMicrotasks()

            expect(manager['_persistence'].saveTicketId).not.toHaveBeenCalled()
            expect(manager.getCurrentTicketId()).toBeNull()
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(mockPosthog.capture).not.toHaveBeenCalledWith('$conversations_widget_loaded', expect.anything())
            expect(ticketRequestCount()).toBe(ticketRequestsAtReset)
        })

        it('does not finish initialization when destroy() runs during a URL restore', async () => {
            const { pending: pendingRestore, defaultImpl } = deferRequests(
                (url, method) => url.endsWith('/widget/restore') && method === 'POST'
            )
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-destroyed')

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushMicrotasks()
            expect(pendingRestore).toHaveLength(1)
            ;(mockPosthog.capture as VitestMock).mockClear()

            manager.destroy()
            await act(async () => {
                pendingRestore.forEach((options) => defaultImpl(options))
            })
            await flushPromises()

            expect(manager['_persistence'].saveTicketId).not.toHaveBeenCalled()
            expect(manager['_persistence'].setWidgetSessionId).not.toHaveBeenCalled()
            expect(mockPosthog.capture).not.toHaveBeenCalledWith('$conversations_loaded', expect.anything())
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(window.location.search).toBe('')
        })
    })

    describe('show and hide', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it('should render widget to DOM during construction', () => {
            // Widget is already rendered from beforeEach via constructor
            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)
        })

        it('should remove widget from DOM when hide() is called', () => {
            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)

            act(() => {
                manager.hide()
            })

            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(manager.isVisible()).toBe(false)
        })

        it('should re-render widget when show() is called after hide()', async () => {
            act(() => {
                manager.hide()
            })
            expect(manager.isVisible()).toBe(false)

            act(() => {
                manager.show()
            })
            await flushPromises()

            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)
        })

        it('should respect saved widget state when re-rendering', async () => {
            ;(manager['_persistence'].loadWidgetState as VitestMock).mockReturnValue('open')
            act(() => {
                manager.hide()
            })

            act(() => {
                manager.show()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(true)
            expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: 'Open chat', exact: true })).not.toBeInTheDocument()
        })
    })

    describe('open and close', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it('opens the chat panel and leaves the widget rendered', () => {
            expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()

            act(() => {
                manager.open()
            })

            expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: 'Open chat', exact: true })).not.toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('open')
            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_widget_state_changed',
                expect.objectContaining({ state: 'open' })
            )
        })

        it('closes the chat panel and keeps the launcher button', () => {
            act(() => {
                manager.open()
            })

            act(() => {
                manager.close()
            })

            expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: 'Close', exact: true })).not.toBeInTheDocument()
            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('closed')
        })

        it('renders the widget with the panel open when open() is called after hide()', async () => {
            act(() => {
                manager.hide()
            })
            expect(manager.isVisible()).toBe(false)

            act(() => {
                manager.open()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(true)
            expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('open')
        })

        it('opens the panel when open() is called before the widget finishes loading', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)

            act(() => {
                manager.open()
            })
            await flushPromises()

            expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('open')
        })

        it('closes the panel when close() is called before the widget finishes loading', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)
            ;(manager['_persistence'].loadWidgetState as VitestMock).mockReturnValue('open')

            act(() => {
                manager.close()
            })
            await flushPromises()

            expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: 'Close', exact: true })).not.toBeInTheDocument()
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('closed')
        })

        it('saves a closed panel when close() is called while the widget is not rendered', () => {
            manager.destroy()
            manager = new ConversationsManager({ ...mockConfig, widgetEnabled: false }, mockPosthog)
            ;(manager['_persistence'].loadWidgetState as VitestMock).mockReturnValue('open')

            manager.close()

            expect(manager.isVisible()).toBe(false)
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('closed')
        })

        it('does not render on a disallowed domain', async () => {
            manager.destroy()
            manager = new ConversationsManager(
                { ...mockConfig, widgetEnabled: false, domains: ['example.com'] },
                mockPosthog
            )

            act(() => {
                manager.open()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(false)
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
        })

        it('does not render when hide() runs before the first paint', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)
            ;(mockPosthog.capture as VitestMock).mockClear()

            act(() => {
                manager.hide()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(false)
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(mockPosthog.capture).not.toHaveBeenCalledWith('$conversations_widget_loaded', expect.anything())
        })

        it('does not render when open() is followed by hide() before the first paint', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)
            ;(mockPosthog.capture as VitestMock).mockClear()

            act(() => {
                manager.open()
                manager.hide()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(false)
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(mockPosthog.capture).not.toHaveBeenCalledWith('$conversations_widget_loaded', expect.anything())
        })

        it('opens the panel when hide() is followed by open() before the first paint', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)

            act(() => {
                manager.hide()
                manager.open()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(true)
            expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
        })

        it('renders a closed panel when show() follows hide() before the first paint', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)

            act(() => {
                manager.hide()
                manager.show()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(true)
            expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()
        })

        it('saves a closed panel when close() is followed by hide() before the first paint', async () => {
            manager.destroy()
            manager = new ConversationsManager(mockConfig, mockPosthog)
            ;(manager['_persistence'].loadWidgetState as VitestMock).mockReturnValue('open')

            act(() => {
                manager.close()
                manager.hide()
            })
            await flushPromises()

            expect(manager.isVisible()).toBe(false)
            expect(manager['_persistence'].saveWidgetState).toHaveBeenCalledWith('closed')
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
        })

        describe('with persisted widget state', () => {
            let storedState: 'open' | 'closed' | null

            beforeEach(() => {
                storedState = null
                ;(manager['_persistence'].loadWidgetState as VitestMock).mockImplementation(() => storedState)
                ;(manager['_persistence'].saveWidgetState as VitestMock).mockImplementation(
                    (state: 'open' | 'closed') => {
                        storedState = state
                    }
                )
            })

            it('saves the final open state when close() then open() run during startup', async () => {
                storedState = 'open'
                act(() => {
                    manager.hide()
                    manager.show()
                    manager.close()
                    manager.open()
                })
                await flushPromises()

                expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
                expect(storedState).toBe('open')
            })

            it('saves the closed state when close() is followed by hide() on a rendered widget', async () => {
                act(() => {
                    manager.open()
                })
                expect(storedState).toBe('open')

                act(() => {
                    manager.close()
                    manager.hide()
                })
                expect(storedState).toBe('closed')

                act(() => {
                    manager.show()
                })
                await flushPromises()

                expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()
            })

            it('saves the open state when open() is followed by hide() on a rendered widget', async () => {
                act(() => {
                    manager.open()
                    manager.hide()
                })
                expect(storedState).toBe('open')

                act(() => {
                    manager.show()
                })
                await flushPromises()

                expect(screen.getByRole('button', { name: 'Close', exact: true })).toBeInTheDocument()
            })
        })
    })

    describe('theme', () => {
        const themeStyles = () => document.querySelectorAll('style[data-ph-conversations-theme]')
        // prepareStylesheet() writes innerText, which jsdom keeps apart from textContent
        const themeCss = () => {
            const style = themeStyles()[0] as HTMLStyleElement | undefined
            return style?.textContent || style?.innerText || ''
        }

        it('injects one theme stylesheet with the remote config color when the widget renders', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(themeStyles()).toHaveLength(1)
            expect(themeStyles()[0].parentNode).toBe(document.head)
            expect(themeCss()).toContain('--ph-conv-primary:#007bff;')
        })

        it('does not inject a stylesheet when the widget is not rendered', () => {
            manager = new ConversationsManager({ ...mockConfig, widgetEnabled: false }, mockPosthog)

            expect(themeStyles()).toHaveLength(0)
        })

        it('applies the init config theme over the remote config color', async () => {
            mockPosthog.config.conversations = { theme: { primary: '#fde047', colorScheme: 'dark' } }
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(themeCss()).toContain('--ph-conv-primary:#fde047;')
            expect(themeCss()).toContain('--ph-conv-bg:#18181b;')
        })

        it('updates the stylesheet in place when setTheme() is called', async () => {
            mockPosthog.config.conversations = { theme: { primary: '#fde047' } }
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            const style = themeStyles()[0]

            manager.setTheme({ background: '#000000' })
            manager.setTheme({ colorScheme: 'auto' })

            expect(themeStyles()).toHaveLength(1)
            expect(themeStyles()[0]).toBe(style)
            expect(themeCss()).toContain('--ph-conv-primary:#fde047;')
            expect(themeCss()).toContain('--ph-conv-bg:#000000;')
            expect(themeCss()).toContain('@media (prefers-color-scheme: dark)')
        })

        it('falls back to the init theme when setTheme() clears a value', async () => {
            mockPosthog.config.conversations = { theme: { primary: '#fde047' } }
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            manager.setTheme({ primary: '#222222' })
            expect(themeCss()).toContain('--ph-conv-primary:#222222;')

            manager.setTheme({ primary: undefined })
            expect(themeCss()).toContain('--ph-conv-primary:#fde047;')
        })

        it('keeps setTheme() changes made while hidden and applies them when shown again', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            act(() => {
                manager.hide()
            })
            expect(themeStyles()).toHaveLength(0)

            manager.setTheme({ primary: '#ff0000' })
            expect(themeStyles()).toHaveLength(0)

            act(() => {
                manager.show()
            })
            await flushPromises()

            expect(themeStyles()).toHaveLength(1)
            expect(themeCss()).toContain('--ph-conv-primary:#ff0000;')
        })

        it('removes the stylesheet on destroy()', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            manager.destroy()

            expect(themeStyles()).toHaveLength(0)
        })

        it('passes the stylesheet with its CSS through prepare_external_dependency_stylesheet', async () => {
            let cssSeenByHook = ''
            const prepare = vi.fn((style: HTMLStyleElement) => {
                cssSeenByHook = style.innerText
                style.nonce = 'test-nonce'
                return style
            })
            mockPosthog.config.prepare_external_dependency_stylesheet = prepare
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(prepare).toHaveBeenCalledTimes(1)
            expect(cssSeenByHook).toContain('--ph-conv-primary:#007bff;')
            expect((themeStyles()[0] as HTMLStyleElement).nonce).toBe('test-nonce')
        })

        it('re-attaches the stylesheet when the page removes it', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            themeStyles()[0].remove()
            act(() => {
                vi.advanceTimersByTime(1000)
            })

            expect(themeStyles()).toHaveLength(1)
        })
    })

    describe('re-attach on SPA navigation', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it.each([
            {
                // SPA framework (e.g. Turbo Drive) replacing document.body detaches
                // our container without any teardown call — the watcher re-attaches it.
                description: 'detaches container via DOM removal (SPA navigation)',
                setup: () => document.getElementById('ph-conversations-widget-container')?.remove(),
                expectInDocument: true,
                expectVisible: true,
            },
            {
                // An intentionally hidden widget must stay hidden after the interval.
                description: 'intentionally hides the widget via hide()',
                setup: () => manager.hide(),
                expectInDocument: false,
                expectVisible: false,
            },
        ])('should handle reattach correctly when $description', ({ setup, expectInDocument, expectVisible }) => {
            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()

            act(() => {
                setup()
            })
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()

            // The re-attach watcher runs every second.
            act(() => {
                vi.advanceTimersByTime(1000)
            })

            if (expectInDocument) {
                expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            } else {
                expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            }
            expect(manager.isVisible()).toBe(expectVisible)
        })
    })

    describe('isVisible', () => {
        it('should return true when widget is rendered', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            expect(manager.isVisible()).toBe(true)
        })

        it('should return false when widget is not rendered (widgetEnabled: false)', () => {
            const configWithWidgetDisabled = {
                ...mockConfig,
                widgetEnabled: false,
            }
            manager = new ConversationsManager(configWithWidgetDisabled, mockPosthog)

            expect(manager.isVisible()).toBe(false)
        })
    })

    describe('show() with widgetEnabled: false', () => {
        it('should render the widget when show() is called even if widgetEnabled was false', async () => {
            const configWithWidgetDisabled = {
                ...mockConfig,
                widgetEnabled: false,
            }
            manager = new ConversationsManager(configWithWidgetDisabled, mockPosthog)

            // Widget should not be rendered initially
            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
            expect(manager.isVisible()).toBe(false)

            // Call show() to manually render the widget
            act(() => {
                manager.show()
            })
            await flushPromises()

            // Now widget should be rendered
            expect(document.getElementById('ph-conversations-widget-container')).toBeInTheDocument()
            expect(manager.isVisible()).toBe(true)
        })

        it('should capture $conversations_widget_loaded when show() triggers widget rendering', async () => {
            const configWithWidgetDisabled = {
                ...mockConfig,
                widgetEnabled: false,
            }
            manager = new ConversationsManager(configWithWidgetDisabled, mockPosthog)

            vi.clearAllMocks()

            act(() => {
                manager.show()
            })
            await flushPromises()

            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_widget_loaded',
                expect.objectContaining({
                    hasExistingTicket: expect.any(Boolean),
                })
            )
        })
    })

    describe('request failure logging', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            vi.clearAllMocks()
        })

        it.each(['getMessages', 'markAsRead', 'getTickets', 'requestRestoreLink', 'restoreFromToken'] as const)(
            'does not re-log handled status-zero failures from %s',
            async (method) => {
                const networkError = new TypeError('Failed to fetch')
                ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                    options.callback({ statusCode: 0, error: networkError })
                })

                const requests = {
                    getMessages: () => manager.getMessages('ticket-123'),
                    markAsRead: () => manager.markAsRead('ticket-123'),
                    getTickets: () => manager.getTickets(),
                    requestRestoreLink: () => manager.requestRestoreLink('person@example.com'),
                    restoreFromToken: () => manager.restoreFromToken('restore-token'),
                }

                const previousDebug = Config.DEBUG
                Config.DEBUG = true
                const infoSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
                const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
                const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

                try {
                    await expect(requests[method]()).rejects.toMatchObject({
                        kind: 'network',
                        message: 'Unable to reach the server. Please check your connection and try again.',
                    })
                    expect(warnSpy).not.toHaveBeenCalled()
                    expect(errorSpy).not.toHaveBeenCalled()
                } finally {
                    infoSpy.mockRestore()
                    warnSpy.mockRestore()
                    errorSpy.mockRestore()
                    Config.DEBUG = previousDebug
                }
            }
        )

        it.each([
            {
                failure: 'HTTP',
                response: { statusCode: 500, json: { detail: 'Internal server error' } },
                kind: 'http',
                message: 'Internal server error',
            },
            {
                failure: 'rate limit',
                response: { statusCode: 429 },
                kind: 'rate_limit',
                message: 'Too many requests. Please wait before trying again.',
            },
            {
                failure: 'invalid response',
                response: { statusCode: 200 },
                kind: 'invalid_response',
                message: 'Invalid response from server',
            },
        ])(
            'logs restore retries once at warning severity for $failure failures',
            async ({ response, kind, message }) => {
                ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                    options.callback(response)
                })

                const previousDebug = Config.DEBUG
                Config.DEBUG = true
                const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
                const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

                try {
                    await expect(manager.restoreFromToken('restore-token')).rejects.toMatchObject({ kind, message })
                    expect(mockPosthog._send_request).toHaveBeenCalledTimes(2)
                    expect(warnSpy).toHaveBeenCalledTimes(1)
                    expect(warnSpy).toHaveBeenCalledWith(
                        expect.stringContaining('[ConversationsManager]'),
                        'Restore token exchange failed, retrying once',
                        expect.objectContaining({ kind, message })
                    )
                    expect(errorSpy).not.toHaveBeenCalled()
                } finally {
                    warnSpy.mockRestore()
                    errorSpy.mockRestore()
                    Config.DEBUG = previousDebug
                }
            }
        )

        it('warns once for a bare status-zero polling response', async () => {
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 0 })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await expect(manager.getTickets()).rejects.toMatchObject({ kind: 'network' })
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(warnSpy).toHaveBeenCalledWith(
                    expect.stringContaining('[ConversationsManager]'),
                    'Network error fetching tickets'
                )
                expect(errorSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })

        it('warns once for a bare status-zero restore response', async () => {
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 0 })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await expect(manager.restoreFromToken('restore-token')).rejects.toMatchObject({ kind: 'network' })
                expect(mockPosthog._send_request).toHaveBeenCalledTimes(2)
                expect(warnSpy).toHaveBeenCalledTimes(1)
                expect(warnSpy).toHaveBeenCalledWith(
                    expect.stringContaining('[ConversationsManager]'),
                    'Restore token exchange failed, retrying once',
                    expect.objectContaining({ kind: 'network' })
                )
                expect(errorSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })

        it.each([429, 500])('logs HTTP polling status %s only once', async (statusCode) => {
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await (manager as any)._loadTickets()
                expect(errorSpy).toHaveBeenCalledTimes(1)
                expect(errorSpy).toHaveBeenCalledWith(
                    expect.stringContaining('[ConversationsManager]'),
                    'Failed to fetch tickets',
                    { status: statusCode }
                )
            } finally {
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })
    })

    describe('sendMessage', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            // Clear mocks after initialization (which calls getTickets)
            vi.clearAllMocks()
        })

        it('should send a message through the API', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: expect.stringContaining('/api/conversations/v1/widget/message'),
                    method: 'POST',
                    data: expect.objectContaining({
                        message: 'Hello!',
                        distinct_id: 'test-distinct-id',
                    }),
                })
            )
        })

        it('should reject with a handled network error without relogging the transport failure', async () => {
            const networkError = new TypeError('Failed to fetch')
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 0, error: networkError })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await expect(manager.sendMessage('Hello!')).rejects.toMatchObject({
                    kind: 'network',
                    message: 'Unable to reach the server. Please check your connection and try again.',
                })
                expect(warnSpy).not.toHaveBeenCalled()
                expect(errorSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })

        it('should keep send-message rate limits at warning severity', async () => {
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 429 })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await expect(manager.sendMessage('Hello!')).rejects.toMatchObject({
                    kind: 'rate_limit',
                    message: 'Too many requests. Please wait before trying again.',
                })
                expect(warnSpy).toHaveBeenCalledWith(
                    expect.stringContaining('[ConversationsManager]'),
                    'Rate limited sending message'
                )
                expect(errorSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })

        it('should log and reject with a handled HTTP error for a server failure', async () => {
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 500, json: { detail: 'Server unavailable' } })
            })

            const previousDebug = Config.DEBUG
            Config.DEBUG = true
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

            try {
                await expect(manager.sendMessage('Hello!')).rejects.toMatchObject({
                    kind: 'http',
                    message: 'Server unavailable',
                })
                expect(errorSpy).toHaveBeenCalledWith(
                    expect.stringContaining('[ConversationsManager]'),
                    'Failed to send message',
                    { status: 500 }
                )
                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
                errorSpy.mockRestore()
                Config.DEBUG = previousDebug
            }
        })

        it('should track message sent event', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            expect(mockPosthog.capture).toHaveBeenCalledWith(
                '$conversations_message_sent',
                expect.objectContaining({
                    ticketId: 'ticket-123',
                    isNewTicket: true,
                    messageLength: 6,
                })
            )
        })

        it('should update ticket ID after sending first message', async () => {
            expect(manager['_currentTicketId']).toBeNull()

            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            expect(manager['_currentTicketId']).toBe('ticket-123')
        })

        it('should include ticket ID in subsequent messages', async () => {
            await act(async () => {
                await manager.sendMessage('First message')
            })
            vi.clearAllMocks()

            await act(async () => {
                await manager.sendMessage('Second message')
            })

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        ticket_id: 'ticket-123',
                        message: 'Second message',
                    }),
                })
            )
        })

        it('should capture session context when creating a new ticket', async () => {
            await act(async () => {
                await manager.sendMessage('First message')
            })

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        session_id: 'test-session-id-123',
                        session_context: expect.objectContaining({
                            session_replay_url: 'https://app.posthog.com/replay/test-session?t=100',
                            current_url: expect.any(String),
                        }),
                    }),
                })
            )
        })

        it('should include session_id and replay_url but no current_url in follow-up messages', async () => {
            // Send first message to create ticket
            await act(async () => {
                await manager.sendMessage('First message')
            })
            vi.clearAllMocks()

            // Send second message to existing ticket
            await act(async () => {
                await manager.sendMessage('Second message')
            })

            const sendRequestCall = (mockPosthog._send_request as VitestMock).mock.calls[0][0]
            // session_id and replay_url should be included for debugging context
            expect(sendRequestCall.data.session_id).toBe('test-session-id-123')
            expect(sendRequestCall.data.session_context).toEqual({
                session_replay_url: 'https://app.posthog.com/replay/test-session?t=100',
                current_url: undefined, // only sent with new tickets
            })
        })

        it('should capture session context when forcing a new ticket', async () => {
            // Send first message
            await act(async () => {
                await manager.sendMessage('First message')
            })
            vi.clearAllMocks()

            // Force new ticket
            await act(async () => {
                await manager.sendMessage('New ticket message', undefined, true)
            })

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        ticket_id: null,
                        session_id: 'test-session-id-123',
                        session_context: expect.objectContaining({
                            session_replay_url: 'https://app.posthog.com/replay/test-session?t=100',
                            current_url: expect.any(String),
                        }),
                    }),
                })
            )
        })

        it('should handle missing session ID gracefully', async () => {
            // Mock get_session_id to return empty string
            ;(mockPosthog.get_session_id as VitestMock).mockReturnValue('')

            await act(async () => {
                await manager.sendMessage('First message')
            })

            const sendRequestCall = (mockPosthog._send_request as VitestMock).mock.calls[0][0]
            expect(sendRequestCall.data.session_id).toBeUndefined()
            // session_context should still be present (has current_url)
            expect(sendRequestCall.data.session_context).toBeDefined()
        })

        it('should handle missing session replay URL gracefully', async () => {
            // Mock get_session_replay_url to return empty string
            ;(mockPosthog.get_session_replay_url as VitestMock).mockReturnValue('')

            await act(async () => {
                await manager.sendMessage('First message')
            })

            const sendRequestCall = (mockPosthog._send_request as VitestMock).mock.calls[0][0]
            // session_id should still be present
            expect(sendRequestCall.data.session_id).toBe('test-session-id-123')
            // session_context should have current_url, replay_url is undefined when empty
            expect(sendRequestCall.data.session_context).toEqual({
                session_replay_url: undefined,
                current_url: expect.any(String),
            })
        })

        it('should call get_session_replay_url with correct parameters', async () => {
            await act(async () => {
                await manager.sendMessage('First message')
            })

            expect(mockPosthog.get_session_replay_url).toHaveBeenCalledWith({
                withTimestamp: true,
                timestampLookBack: 30,
            })
        })

        it('should handle error during session context capture without failing message send', async () => {
            // Mock get_session_id to throw an error
            ;(mockPosthog.get_session_id as VitestMock).mockImplementation(() => {
                throw new Error('Session ID error')
            })

            // Message should still send successfully
            await act(async () => {
                await manager.sendMessage('First message')
            })

            // Verify message was sent even though session capture failed
            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        message: 'First message',
                    }),
                })
            )
        })
    })

    describe('message polling', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            // Send a message to create a ticket, then let the poll loop schedule its next tick
            await act(async () => {
                await manager.sendMessage('Hello!')
            })
            await flushMicrotasks()
            vi.clearAllMocks()
        })

        it('should poll for messages at regular intervals', async () => {
            // Widget is closed by default, so it polls at the slower 15s cadence
            act(() => {
                vi.advanceTimersByTime(15000)
            })

            // Should have made a getMessages request
            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: expect.stringContaining('/widget/messages/ticket-123'),
                    method: 'GET',
                    timestampMode: 'query',
                })
            )
        })

        it('should include widget_session_id in getMessages request', async () => {
            act(() => {
                vi.advanceTimersByTime(15000)
            })

            expect(mockPosthog._send_request).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: expect.stringContaining('widget_session_id=test-widget-session-id'),
                })
            )
        })

        it('should not include distinct_id in getMessages request for security', async () => {
            act(() => {
                vi.advanceTimersByTime(15000)
            })

            const calls = (mockPosthog._send_request as VitestMock).mock.calls
            const getMessagesCall = calls.find((call) => call[0].url.includes('/widget/messages/'))
            expect(getMessagesCall[0].url).not.toContain('distinct_id=')
        })

        it('should not poll while restore request view is active', async () => {
            manager['_currentView'] = 'restore_request'

            act(() => {
                vi.advanceTimersByTime(15000)
            })

            expect(mockPosthog._send_request).not.toHaveBeenCalled()
        })

        describe('status 0 circuit breaker', () => {
            let nextStatusCode = 200

            const pollWith = async (statusCode: number) => {
                nextStatusCode = statusCode
                await act(async () => {
                    await manager['_poll']()
                })
            }

            const setOnline = (value: boolean) => {
                Object.defineProperty(window.navigator, 'onLine', { value, configurable: true })
            }

            beforeEach(() => {
                nextStatusCode = 200
                ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                    options.callback({
                        statusCode: nextStatusCode,
                        json: nextStatusCode === 200 ? createMockGetMessagesResponse() : null,
                    })
                })
            })

            afterEach(() => {
                delete (window.navigator as any).onLine
            })

            it('stops polling after 3 consecutive online status-0 failures', async () => {
                for (let i = 0; i < 3; i++) {
                    await pollWith(0)
                }
                expect(mockPosthog._send_request).toHaveBeenCalledTimes(3)

                await pollWith(0)

                expect(mockPosthog._send_request).toHaveBeenCalledTimes(3)
            })

            it('also gates direct polling entrypoints after the breaker trips', async () => {
                for (let i = 0; i < 3; i++) {
                    await pollWith(0)
                }

                await act(async () => {
                    await manager['_pollMessages']()
                    await manager['_pollTickets']()
                })

                expect(mockPosthog._send_request).toHaveBeenCalledTimes(3)
            })

            it('resets the polling status-0 budget after any HTTP response', async () => {
                await pollWith(0)
                await pollWith(0)
                await pollWith(500)
                await pollWith(0)
                await pollWith(0)

                await pollWith(0)

                expect(mockPosthog._send_request).toHaveBeenCalledTimes(6)
            })

            it('does not count status-0 failures while the browser reports itself offline', async () => {
                setOnline(false)
                for (let i = 0; i < 3; i++) {
                    await pollWith(0)
                }
                setOnline(true)

                await pollWith(0)

                expect(mockPosthog._send_request).toHaveBeenCalledTimes(4)
            })

            it('reopens polling on the online event', async () => {
                for (let i = 0; i < 3; i++) {
                    await pollWith(0)
                }
                await pollWith(0)
                expect(mockPosthog._send_request).toHaveBeenCalledTimes(3)

                window.dispatchEvent(new Event('online'))
                await pollWith(0)

                expect(mockPosthog._send_request).toHaveBeenCalledTimes(4)
            })
        })
    })

    describe('polling backpressure', () => {
        const getRequestUrls = (): string[] =>
            (mockPosthog._send_request as VitestMock).mock.calls.map((call) => call[0].url as string)

        it('does not poll when there are no conversations', async () => {
            // Default mock serves an empty ticket list, so the widget boots with
            // nothing to poll and the loop should pause itself.
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
            vi.clearAllMocks()

            act(() => {
                vi.advanceTimersByTime(60000)
            })

            expect(mockPosthog._send_request).not.toHaveBeenCalled()
        })

        it('resumes polling after a message is sent', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            await act(async () => {
                await manager.sendMessage('Hello!')
            })
            await flushMicrotasks()
            vi.clearAllMocks()

            // Loop was paused at boot (no tickets); sending must restart it.
            act(() => {
                vi.advanceTimersByTime(15000)
            })

            expect(getRequestUrls().some((url) => url.includes('/widget/messages/ticket-123'))).toBe(true)
        })

        it('polls at the faster open cadence while the widget is open', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            // Open the widget, then flush the immediate poll the state change triggers.
            act(() => {
                manager['_handleStateChange']('open')
            })
            await flushMicrotasks()
            vi.clearAllMocks()

            // 5s is enough while open, whereas a closed widget would need 15s.
            act(() => {
                vi.advanceTimersByTime(5000)
            })

            expect(getRequestUrls().some((url) => url.includes('/widget/messages/ticket-123'))).toBe(true)
        })

        it('keeps polling the tickets view while the ticket list fails to load after an identity change', async () => {
            const tickets = [
                { id: 'ticket-1', status: 'open', unread_count: 0 },
                { id: 'ticket-2', status: 'open', unread_count: 0 },
            ]
            let ticketsStatusCode = 200
            vi.mocked(mockPosthog._send_request).mockImplementation((options: any) => {
                if (options.method === 'GET' && options.url.includes('/widget/tickets')) {
                    options.callback({ statusCode: ticketsStatusCode, json: { results: tickets, has_more: false } })
                }
            })
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            ;(mockPosthog as any).config.identity_distinct_id = 'user_456'
            ;(mockPosthog as any).config.identity_hash = 'def456hash'
            ticketsStatusCode = 500
            manager.setIdentity()
            await flushMicrotasks()
            // The poll that was already scheduled fails too, so no ticket list has loaded for the new identity.
            act(() => {
                vi.advanceTimersByTime(15000)
            })
            await flushMicrotasks()

            ticketsStatusCode = 200
            vi.clearAllMocks()
            act(() => {
                vi.advanceTimersByTime(15000)
            })

            expect(getRequestUrls().some((url) => url.includes('/widget/tickets'))).toBe(true)
        })

        it('backs off exponentially after repeated 429 poll responses and recovers on success', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            manager['_currentTicketId'] = 'ticket-123'
            manager['_currentView'] = 'messages'
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 429, json: null })
            })

            await act(async () => {
                await manager['_poll']()
            })
            expect(manager['_nextPollDelayMs']()).toBe(5000)

            await act(async () => {
                await manager['_poll']()
            })
            expect(manager['_nextPollDelayMs']()).toBe(10000)

            await act(async () => {
                await manager['_poll']()
            })
            expect(manager['_nextPollDelayMs']()).toBe(20000)

            // A successful poll clears the backoff and returns to the normal cadence.
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 200, json: createMockGetMessagesResponse() })
            })
            await act(async () => {
                await manager['_poll']()
            })
            expect(manager['_consecutivePollingRateLimitFailures']).toBe(0)
            expect(manager['_nextPollDelayMs']()).toBe(15000)
        })

        it('does not spawn parallel poll loops when the widget is toggled rapidly', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            await act(async () => {
                await manager.sendMessage('Hello!')
            })
            await flushMicrotasks()

            // Toggle open/closed several times in one tick. Each toggle stops and
            // restarts the loop; without generation guarding, the in-flight chains
            // would each reschedule and we'd end up with multiple concurrent timers.
            act(() => {
                manager['_handleStateChange']('closed')
                manager['_handleStateChange']('open')
                manager['_handleStateChange']('closed')
                manager['_handleStateChange']('open')
            })
            await flushMicrotasks()
            vi.clearAllMocks()

            // One open interval should produce exactly one poll, not several.
            act(() => {
                vi.advanceTimersByTime(5000)
            })

            const getMessagesCalls = (mockPosthog._send_request as VitestMock).mock.calls.filter((call) =>
                (call[0].url as string).includes('/widget/messages/ticket-123')
            )
            expect(getMessagesCalls).toHaveLength(1)
        })

        it('recovers immediately when the browser comes back online during a 429 backoff', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            await act(async () => {
                await manager.sendMessage('Hello!')
            })
            await flushMicrotasks()

            // Drive several 429s so the next poll is scheduled far out (backoff).
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 429, json: null })
            })
            for (const delay of [15000, 5000, 10000, 20000]) {
                await act(async () => {
                    vi.advanceTimersByTime(delay)
                })
                await flushMicrotasks()
            }
            expect(manager['_nextPollDelayMs']()).toBeGreaterThan(15000)

            // Server recovers; coming back online must poll now, not after the backoff.
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 200, json: createMockGetMessagesResponse() })
            })
            vi.clearAllMocks()
            act(() => {
                window.dispatchEvent(new Event('online'))
            })
            await flushMicrotasks()

            const getMessagesCalls = (mockPosthog._send_request as VitestMock).mock.calls.filter((call) =>
                (call[0].url as string).includes('/widget/messages/ticket-123')
            )
            expect(getMessagesCalls).toHaveLength(1)
            expect(manager['_consecutivePollingRateLimitFailures']).toBe(0)
            for (const [delay, expected] of [
                [15000, 2],
                [15000, 3],
                [10000, 3],
                [5000, 4],
            ]) {
                await act(async () => {
                    vi.advanceTimersByTime(delay)
                })
                await flushMicrotasks()
                expect(
                    (mockPosthog._send_request as VitestMock).mock.calls.filter(
                        ([request]) => request.method === 'GET' && request.url.includes('/widget/messages/ticket-123')
                    )
                ).toHaveLength(expected)
            }
        })

        it('caps the 429 backoff at one minute', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            manager['_currentTicketId'] = 'ticket-123'
            manager['_currentView'] = 'messages'
            ;(mockPosthog._send_request as VitestMock).mockImplementation((options) => {
                options.callback({ statusCode: 429, json: null })
            })

            for (let i = 0; i < 8; i++) {
                await act(async () => {
                    await manager['_poll']()
                })
            }

            expect(manager['_nextPollDelayMs']()).toBe(60000)
        })
    })

    describe('identify handling', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it('should set up identify listener', () => {
            expect(mockPosthog.on).toHaveBeenCalledWith('eventCaptured', expect.any(Function))
        })

        it('should have an unsubscribe function', () => {
            expect(manager['_unsubscribeIdentifyListener']).toBeDefined()
            expect(manager['_unsubscribeIdentifyListener']).toBe(vi.mocked(mockPosthog.on).mock.results[0].value)
        })
    })

    describe('destroy', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it('should stop polling on destroy', async () => {
            await act(async () => {
                await manager.sendMessage('Start polling')
            })
            await flushMicrotasks()
            const messageRequests = () =>
                vi
                    .mocked(mockPosthog._send_request)
                    .mock.calls.filter(
                        ([request]) => request.method === 'GET' && request.url.includes('/widget/messages/ticket-123')
                    ).length
            const initial = messageRequests()
            expect(initial).toBeGreaterThan(0)
            await act(async () => {
                vi.advanceTimersByTime(15000)
            })
            await flushMicrotasks()
            expect(messageRequests()).toBe(initial + 1)
            manager.destroy()
            const atDestroy = messageRequests()
            for (let i = 0; i < 4; i++) {
                await act(async () => {
                    vi.advanceTimersByTime(15000)
                })
                await flushMicrotasks()
            }
            expect(messageRequests()).toBe(atDestroy)
        })

        it('should remove widget from DOM on destroy', () => {
            const container = document.getElementById('ph-conversations-widget-container')
            expect(container).toBeInTheDocument()

            manager.destroy()

            expect(document.getElementById('ph-conversations-widget-container')).not.toBeInTheDocument()
        })

        it('should unsubscribe from identify listener on destroy', () => {
            const mockUnsubscribe = vi.mocked(mockPosthog.on).mock.results[0].value
            manager.destroy()
            expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
            manager.destroy()
            expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
        })
    })

    describe('API integration', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        describe('sendMessage API', () => {
            it('should send message with correct payload including widget_session_id', async () => {
                await act(async () => {
                    await manager.sendMessage('Hello!')
                })

                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        method: 'POST',
                        url: expect.stringContaining('/api/conversations/v1/widget/message'),
                        data: expect.objectContaining({
                            widget_session_id: 'test-widget-session-id',
                            distinct_id: 'test-distinct-id',
                            message: 'Hello!',
                            traits: expect.objectContaining({
                                name: 'Test User',
                                email: 'test@example.com',
                            }),
                        }),
                        headers: {
                            'X-Conversations-Token': 'test-token',
                        },
                    })
                )
            })
        })

        describe('getMessages API', () => {
            it('should fetch messages with widget_session_id in query params', async () => {
                // Send a message to create a ticket
                await act(async () => {
                    await manager.sendMessage('Hello!')
                })
                await flushMicrotasks()
                vi.clearAllMocks()

                // Trigger poll (widget closed by default -> 15s cadence)
                act(() => {
                    vi.advanceTimersByTime(15000)
                })

                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        method: 'GET',
                        timestampMode: 'query',
                        url: expect.stringContaining('/api/conversations/v1/widget/messages/ticket-123'),
                        headers: {
                            'X-Conversations-Token': 'test-token',
                        },
                    })
                )

                // Verify widget_session_id is in URL
                const callArgs = vi.mocked(mockPosthog._send_request).mock.calls[0][0]
                expect(new URL(callArgs.url).searchParams.get('widget_session_id')).toBe('test-widget-session-id')
            })

            it('should update _currentTicketId when getMessages is called with explicit ticketId', async () => {
                // Start with no ticket
                expect(manager['_currentTicketId']).toBeNull()

                // Call getMessages with a specific ticket ID
                await act(async () => {
                    await manager.getMessages('different-ticket-456')
                })

                // _currentTicketId should now be updated to the new ticket
                expect(manager['_currentTicketId']).toBe('different-ticket-456')
            })

            it('should switch ticket when getMessages is called with different ticketId', async () => {
                // Send a message to create initial ticket
                await act(async () => {
                    await manager.sendMessage('Hello!')
                })
                expect(manager['_currentTicketId']).toBe('ticket-123')

                // Switch to a different ticket by calling getMessages with explicit ticketId
                await act(async () => {
                    await manager.getMessages('another-ticket-789')
                })

                // Should have updated to the new ticket ID
                expect(manager['_currentTicketId']).toBe('another-ticket-789')
            })

            it('should send messages to the correct ticket after switching via getMessages', async () => {
                // Send initial message to create ticket-123
                await act(async () => {
                    await manager.sendMessage('Hello!')
                })
                expect(manager['_currentTicketId']).toBe('ticket-123')

                // Switch to a different ticket
                await act(async () => {
                    await manager.getMessages('switched-ticket-999')
                })
                expect(manager['_currentTicketId']).toBe('switched-ticket-999')

                vi.clearAllMocks()

                // Send another message - should go to the switched ticket
                await act(async () => {
                    await manager.sendMessage('Message after switch')
                })

                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        data: expect.objectContaining({
                            ticket_id: 'switched-ticket-999',
                            message: 'Message after switch',
                        }),
                    })
                )
            })
        })

        describe('markAsRead API', () => {
            it('should call markAsRead API with correct format when unread messages exist', async () => {
                manager['_unreadCount'] = 2
                const response = await manager.markAsRead('ticket-unread')
                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        url: 'https://test.posthog.com/api/conversations/v1/widget/messages/ticket-unread/read',
                        method: 'POST',
                        headers: { 'X-Conversations-Token': 'test-token' },
                        data: { widget_session_id: 'test-widget-session-id' },
                    })
                )
                expect(response).toEqual({ success: true, unread_count: 0 })
            })

            it('should update _currentTicketId when markAsRead is called with explicit ticketId', async () => {
                // Send a message to create initial ticket
                await act(async () => {
                    await manager.sendMessage('Hello!')
                })
                expect(manager['_currentTicketId']).toBe('ticket-123')

                // Mark a different ticket as read
                await act(async () => {
                    await manager.markAsRead('marked-ticket-999')
                })

                // Should have switched to the new ticket
                expect(manager['_currentTicketId']).toBe('marked-ticket-999')
            })
        })

        describe('requestRestoreLink API', () => {
            it('should request restore link with normalized email and request_url', async () => {
                await act(async () => {
                    const response = await manager.requestRestoreLink('  TEST@Example.com ')
                    expect(response).toEqual({ ok: true })
                })

                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        method: 'POST',
                        url: expect.stringContaining('/api/conversations/v1/widget/restore/request'),
                        data: expect.objectContaining({
                            email: 'test@example.com',
                            request_url: window.location.href,
                        }),
                    })
                )
            })

            it('should not include request_url in query params for restore link request', async () => {
                await act(async () => {
                    await manager.requestRestoreLink('test@example.com')
                })

                expect(mockPosthog._send_request).toHaveBeenCalledWith(
                    expect.objectContaining({
                        method: 'POST',
                        url: expect.not.stringContaining('request_url='),
                    })
                )
            })
        })
    })

    describe('persistence integration', () => {
        beforeEach(async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()
        })

        it('should save ticket ID after sending message', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            expect(manager['_currentTicketId']).toBe('ticket-123')
            expect(manager['_persistence'].saveTicketId).toHaveBeenCalledWith('ticket-123')
            expect(manager['_persistence'].loadTicketId()).toBe('ticket-123')
        })

        it('should load saved widget state when re-rendered after hide', async () => {
            // Hide the widget
            act(() => {
                manager.hide()
            })
            expect(manager.isVisible()).toBe(false)

            // Re-show the widget - it should load saved state from persistence
            act(() => {
                manager.show()
            })
            await flushPromises()
            expect(manager.isVisible()).toBe(true)
            expect(screen.getByRole('button', { name: 'Open chat', exact: true })).toBeInTheDocument()
            expect(screen.queryByRole('button', { name: 'Close', exact: true })).not.toBeInTheDocument()
            // Widget state is loaded from persistence in _initializeWidget
            // The persistence mock returns 'closed' for loadWidgetState
        })
    })

    describe('single open ticket navigation', () => {
        const openTicket = {
            id: 'ticket-open-1',
            status: 'open',
            message_count: 2,
            created_at: '2023-01-01T00:00:00Z',
            last_message_at: '2023-01-01T00:05:00Z',
            last_message: 'still waiting on this',
            unread_count: 0,
        }

        // Serve a fixed set of tickets for the tickets endpoint, keeping the other
        // endpoint responses from the default mock so message/greeting flows still work.
        const serveTickets = (tickets: unknown[]): void => {
            vi.mocked(mockPosthog._send_request).mockImplementation((options: any) => {
                const url = options.url as string
                const method = options.method as string
                if (method === 'GET' && url.includes('/widget/tickets')) {
                    options.callback({ statusCode: 200, json: { results: tickets, has_more: false } })
                } else if (method === 'GET' && url.includes('/widget/messages/')) {
                    options.callback({ statusCode: 200, json: createMockGetMessagesResponse() })
                } else if (method === 'POST' && url.includes('/read')) {
                    options.callback({ statusCode: 200, json: createMockMarkAsReadResponse() })
                }
            })
        }

        // Flush pending microtasks without running the recurring polling timers
        // (vi.runAllTimers would loop forever once _startPolling has set intervals).
        const flushMicrotasks = async (): Promise<void> => {
            await act(async () => {
                await Promise.resolve()
                await Promise.resolve()
            })
        }

        it('lets a user with one open ticket reach the ticket list to start a new conversation', async () => {
            serveTickets([openTicket])
            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            // The widget boots straight into the single open conversation
            fireEvent.click(screen.getByLabelText('Open chat'))
            await flushMicrotasks()

            // Back-to-tickets navigation must be present so the user isn't locked in
            const backButton = screen.getByLabelText('Back to conversations')
            expect(backButton).toBeInTheDocument()

            // Going back reveals the ticket list, which exposes "New conversation"
            fireEvent.click(backButton)
            await flushMicrotasks()

            expect(screen.getByText('New conversation')).toBeInTheDocument()
        })
    })
})
