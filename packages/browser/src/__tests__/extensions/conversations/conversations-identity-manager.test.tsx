import type { Mock as VitestMock } from 'vitest'
import { ConversationsManager } from '../../../extensions/conversations/external'
import { ConversationsRemoteConfig } from '../../../posthog-conversations-types'
import { PostHog } from '../../../posthog-core'
import '@testing-library/jest-dom'
import { act } from '@testing-library/preact'

const persistenceState: { restored: boolean; rotations: number; owner: string | null } = {
    restored: false,
    rotations: 0,
    owner: null,
}

vi.mock('../../../extensions/conversations/external/persistence', () => {
    return {
        ConversationsPersistence: vi.fn().mockImplementation(() => {
            let storedTicketId: string | null = null
            return {
                getOrCreateWidgetSessionId: vi.fn().mockReturnValue('test-widget-session-id'),
                isNewWidgetSession: vi.fn().mockReturnValue(false),
                setWidgetSessionId: vi.fn(),
                isRestoredWidgetSession: vi.fn(() => persistenceState.restored),
                markWidgetSessionRestored: vi.fn(() => {
                    persistenceState.restored = true
                }),
                getWidgetSessionOwner: vi.fn(() => persistenceState.owner),
                setWidgetSessionOwner: vi.fn((owner: string) => {
                    persistenceState.owner = owner
                }),
                rotateWidgetSessionId: vi.fn(() => {
                    persistenceState.owner = null
                    persistenceState.restored = false
                    return `rotated-widget-session-id-${++persistenceState.rotations}`
                }),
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

describe('ConversationsManager Identity Verification', () => {
    let manager: ConversationsManager
    let mockPosthog: PostHog
    let mockConfig: ConversationsRemoteConfig

    const createMockGetTicketsResponse = () => ({
        results: [],
        has_more: false,
    })

    beforeEach(() => {
        persistenceState.restored = false
        persistenceState.rotations = 0
        persistenceState.owner = null
        document.body.innerHTML = ''
        localStorage.clear()
        vi.clearAllMocks()
        vi.useFakeTimers()
        window.history.replaceState({}, '', '/')

        Element.prototype.scrollIntoView = vi.fn()

        mockConfig = {
            enabled: true,
            widgetEnabled: false,
            token: 'test-token',
        }

        mockPosthog = {
            config: {
                token: 'test-token',
                api_host: 'https://test.posthog.com',
            },
            _send_request: vi.fn((options) => {
                const url = options.url as string
                const method = options.method as string
                if (url.includes('/widget/tickets') && method === 'GET') {
                    options.callback({
                        statusCode: 200,
                        json: createMockGetTicketsResponse(),
                    })
                } else if (method === 'POST' && url.endsWith('/widget/message')) {
                    options.callback({
                        statusCode: 200,
                        json: {
                            ticket_id: 'ticket-123',
                            message_id: 'msg-456',
                            ticket_status: 'open',
                            created_at: '2023-01-01T00:00:00Z',
                            unread_count: 0,
                        },
                    })
                } else if (url.includes('/read') && method === 'POST') {
                    options.callback({
                        statusCode: 200,
                        json: { success: true, unread_count: 0 },
                    })
                } else if (url.includes('/widget/messages/') && method === 'GET') {
                    options.callback({
                        statusCode: 200,
                        json: {
                            ticket_id: 'ticket-123',
                            ticket_status: 'open',
                            messages: [],
                            has_more: false,
                            unread_count: 0,
                        },
                    })
                }
            }),
            requestRouter: {
                endpointFor: vi.fn((_type: string, path: string) => `https://test.posthog.com${path}`),
            },
            get_distinct_id: vi.fn().mockReturnValue('test-distinct-id'),
            get_property: vi.fn().mockReturnValue(undefined),
            get_session_id: vi.fn().mockReturnValue('test-session-id'),
            get_session_replay_url: vi.fn().mockReturnValue(null),
            persistence: {
                props: {},
                get_property: vi.fn(),
                register: vi.fn(),
                unregister: vi.fn(),
                isDisabled: vi.fn().mockReturnValue(false),
            },
            capture: vi.fn(),
            on: vi.fn().mockReturnValue(vi.fn()),
            _isIdentified: vi.fn().mockReturnValue(false),
        } as unknown as PostHog
    })

    afterEach(() => {
        vi.useRealTimers()
        if (manager) {
            manager.destroy()
        }
    })

    const flushPromises = async () => {
        await act(async () => {
            await Promise.resolve()
            vi.runAllTimers()
        })
    }

    describe('init-time identity from config', () => {
        it('should use identity from top-level posthog.config during construction', async () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'

            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('identity_distinct_id=user_123')
            expect(url).toContain('identity_hash=abc123hash')
            expect(url).toContain(`widget_session_id=${manager.getWidgetSessionId()}`)
        })

        it('should skip restore token when identity config is set', async () => {
            window.history.replaceState({}, '', '/?ph_conv_restore=restore-token-1')
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'

            manager = new ConversationsManager(mockConfig, mockPosthog)
            await flushPromises()

            // Should NOT call the restore endpoint
            const calls = (mockPosthog._send_request as VitestMock).mock.calls
            const restoreCalls = calls.filter(
                (c: any) => c[0].url?.includes('/widget/restore') && c[0].method === 'POST'
            )
            expect(restoreCalls).toHaveLength(0)
        })

        it('should use widget_session_id when config fields are undefined', async () => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('widget_session_id')
            expect(url).not.toContain('identity_distinct_id')
        })

        it('should use widget_session_id when only one config field is set', async () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'

            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('widget_session_id')
            expect(url).not.toContain('identity_hash')
        })

        it('should use widget_session_id when only the base hash is set', async () => {
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'

            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            const url = call[0].url as string
            expect(url).toContain('widget_session_id')
            expect(url).not.toContain('identity_distinct_id')
            expect(url).not.toContain('identity_hash')
        })

        it('should not use claims without the base identity pair', async () => {
            ;(mockPosthog as any).config.identity_claims = {
                email: { value: 'viewer@example.com', hash: 'email-claim-hash' },
            }

            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            const url = call[0].url as string
            expect(url).toContain('widget_session_id')
            expect(url).not.toContain('identity_email')
            expect(url).not.toContain('identity_hash_email')
        })

        it('should ignore incomplete and reserved claims while forwarding valid claims generically', async () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'
            ;(mockPosthog as any).config.identity_claims = {
                organization: { value: 'posthog', hash: 'organization-claim-hash' },
                email: { value: 'viewer@example.com' },
                empty_value: { value: '', hash: 'empty-value-hash' },
                empty_hash: { value: 'ignored', hash: '' },
                distinct_id: { value: 'other-user', hash: 'other-user-hash' },
                hash: { value: 'other-base-hash', hash: 'hash-claim-hash' },
                hash_organization: { value: 'other-organization-hash', hash: 'nested-hash-claim-hash' },
            }

            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            const url = call[0].url as string
            expect(url).toContain('identity_organization=posthog')
            expect(url).toContain('identity_hash_organization=organization-claim-hash')
            expect(url).toContain('identity_distinct_id=user_123')
            expect(url).toContain('identity_hash=abc123hash')
            expect(url).not.toContain('identity_email')
            expect(url).not.toContain('identity_empty_value')
            expect(url).not.toContain('identity_empty_hash')
            expect(url).not.toContain('other-user')
            expect(url).not.toContain('other-base-hash')
            expect(url).not.toContain('other-organization-hash')
        })
    })

    describe('setIdentity / clearIdentity', () => {
        beforeEach(() => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
        })

        it('should trigger ticket reload on setIdentity', () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_456'
            ;(mockPosthog as any).config.identity_hash = 'def456hash'
            vi.clearAllMocks()

            manager.setIdentity()

            const calls = (mockPosthog._send_request as VitestMock).mock.calls
            const ticketCalls = calls.filter((c: any) => c[0].url?.includes('/widget/tickets'))
            expect(ticketCalls.length).toBeGreaterThan(0)
        })

        const lastTicketsUrl = (): string => {
            const calls = (mockPosthog._send_request as VitestMock).mock.calls.filter(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            return calls[calls.length - 1][0].url as string
        }

        it.each([
            ['the first login keeps the session and hands it over', false, null, null, 'test-widget-session-id'],
            ['a session from a restore link is not handed over', true, null, null, null],
            ['switching users hands over a new session', false, 'user_123', null, 'rotated-widget-session-id-1'],
            [
                'a session handed to another user on an earlier load is rotated',
                false,
                null,
                'user_123',
                'rotated-widget-session-id-1',
            ],
        ])('setIdentity: %s', (_name, restored, previousIdentity, storedOwner, expectedHandover) => {
            persistenceState.restored = restored
            persistenceState.owner = storedOwner
            if (previousIdentity) {
                ;(mockPosthog as any).config.identity_distinct_id = previousIdentity
                ;(mockPosthog as any).config.identity_hash = 'abc123hash'
                manager.setIdentity()
            }
            ;(mockPosthog as any).config.identity_distinct_id = 'user_456'
            ;(mockPosthog as any).config.identity_hash = 'def456hash'
            vi.clearAllMocks()

            manager.setIdentity()

            const url = lastTicketsUrl()
            expect(url).toContain('identity_distinct_id=user_456')
            if (expectedHandover) {
                expect(url).toContain(`widget_session_id=${expectedHandover}`)
            } else {
                expect(url).not.toContain('widget_session_id')
            }
        })

        it('should give the next anonymous visitor a new session after clearIdentity', () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_456'
            ;(mockPosthog as any).config.identity_hash = 'def456hash'
            manager.setIdentity()
            delete (mockPosthog as any).config.identity_distinct_id
            delete (mockPosthog as any).config.identity_hash

            manager.clearIdentity()

            expect(manager.getWidgetSessionId()).toBe('rotated-widget-session-id-1')
            expect(lastTicketsUrl()).toContain('widget_session_id=rotated-widget-session-id-1')
        })

        it('should use widget_session_id after clearIdentity', async () => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_456'
            ;(mockPosthog as any).config.identity_hash = 'def456hash'

            manager.setIdentity()

            await act(async () => {
                await manager.sendMessage('Identity-owned ticket')
            })
            expect(manager.getCurrentTicketId()).toBe('ticket-123')
            delete (mockPosthog as any).config.identity_distinct_id
            delete (mockPosthog as any).config.identity_hash
            manager.clearIdentity()
            expect(manager.getCurrentTicketId()).toBeNull()
            expect(manager['_persistence'].clearTicketId).toHaveBeenCalled()
            vi.clearAllMocks()

            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('widget_session_id')
            expect(url).not.toContain('identity_distinct_id')
        })
    })

    describe('API calls in identity mode', () => {
        beforeEach(() => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'
            ;(mockPosthog as any).config.identity_claims = {
                email: { value: 'viewer@example.com', hash: 'email-claim-hash' },
                organization: { value: 'posthog', hash: 'organization-claim-hash' },
            }
            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()
        })

        it('sendMessage should include identity fields and the widget_session_id', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/message') && c[0].method === 'POST'
            )
            expect(call).toBeDefined()
            const data = call[0].data
            expect(data.identity_distinct_id).toBe('user_123')
            expect(data.identity_hash).toBe('abc123hash')
            expect(data.identity_email).toBe('viewer@example.com')
            expect(data.identity_hash_email).toBe('email-claim-hash')
            expect(data.identity_organization).toBe('posthog')
            expect(data.identity_hash_organization).toBe('organization-claim-hash')
            expect(data.distinct_id).toBe('user_123')
            expect(data.widget_session_id).toBe(manager.getWidgetSessionId())
        })

        it('getMessages should include identity fields in query params', async () => {
            await act(async () => {
                await manager.getMessages('ticket-123')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/messages/ticket-123') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('identity_distinct_id=user_123')
            expect(url).toContain('identity_hash=abc123hash')
            expect(url).toContain('identity_email=viewer%40example.com')
            expect(url).toContain('identity_hash_email=email-claim-hash')
            expect(url).toContain('identity_organization=posthog')
            expect(url).toContain('identity_hash_organization=organization-claim-hash')
            expect(url).toContain(`widget_session_id=${manager.getWidgetSessionId()}`)
        })

        it('markAsRead should include identity fields in body', async () => {
            await act(async () => {
                await manager.markAsRead('ticket-123')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/read') && c[0].method === 'POST'
            )
            expect(call).toBeDefined()
            const data = call[0].data
            expect(data.identity_distinct_id).toBe('user_123')
            expect(data.identity_hash).toBe('abc123hash')
            expect(data.identity_email).toBe('viewer@example.com')
            expect(data.identity_hash_email).toBe('email-claim-hash')
            expect(data.identity_organization).toBe('posthog')
            expect(data.identity_hash_organization).toBe('organization-claim-hash')
            expect(data.widget_session_id).toBe(manager.getWidgetSessionId())
        })

        it('getTickets should include identity fields in query params', async () => {
            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('identity_distinct_id=user_123')
            expect(url).toContain('identity_hash=abc123hash')
            expect(url).toContain('identity_email=viewer%40example.com')
            expect(url).toContain('identity_hash_email=email-claim-hash')
            expect(url).toContain('identity_organization=posthog')
            expect(url).toContain('identity_hash_organization=organization-claim-hash')
            expect(url).toContain(`widget_session_id=${manager.getWidgetSessionId()}`)
        })
    })

    describe('API calls with base identity and no claims', () => {
        beforeEach(() => {
            ;(mockPosthog as any).config.identity_distinct_id = 'user_123'
            ;(mockPosthog as any).config.identity_hash = 'abc123hash'
            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()
        })

        it('should preserve the existing request shape for all endpoints', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
                await manager.getMessages('ticket-123')
                await manager.markAsRead('ticket-123')
                await manager.getTickets()
            })

            const calls = (mockPosthog._send_request as VitestMock).mock.calls.map((call: any[]) => call[0])
            const sendMessageCall = calls.find(
                (call: any) => call.url?.endsWith('/widget/message') && call.method === 'POST'
            )
            const getMessagesCall = calls.find(
                (call: any) => call.url?.includes('/widget/messages/ticket-123?') && call.method === 'GET'
            )
            const markAsReadCall = calls.find((call: any) => call.url?.includes('/read') && call.method === 'POST')
            const getTicketsCall = calls.find(
                (call: any) => call.url?.includes('/widget/tickets') && call.method === 'GET'
            )

            expect(sendMessageCall.data).toEqual(
                expect.objectContaining({
                    identity_distinct_id: 'user_123',
                    identity_hash: 'abc123hash',
                    distinct_id: 'user_123',
                    widget_session_id: 'test-widget-session-id',
                })
            )
            expect(sendMessageCall.data.identity_email).toBeUndefined()
            expect(markAsReadCall.data).toEqual({
                identity_distinct_id: 'user_123',
                identity_hash: 'abc123hash',
            })

            for (const call of [getMessagesCall, getTicketsCall]) {
                expect(call.url).toContain('identity_distinct_id=user_123')
                expect(call.url).toContain('identity_hash=abc123hash')
                expect(call.url).not.toContain('identity_email')
                expect(call.url).not.toContain('widget_session_id')
            }
        })
    })

    describe('API calls in legacy mode (no identity)', () => {
        beforeEach(() => {
            manager = new ConversationsManager(mockConfig, mockPosthog)
            vi.clearAllMocks()
        })

        it('sendMessage should include widget_session_id', async () => {
            await act(async () => {
                await manager.sendMessage('Hello!')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/message') && c[0].method === 'POST'
            )
            expect(call).toBeDefined()
            const data = call[0].data
            expect(data.widget_session_id).toBe('test-widget-session-id')
            expect(data.distinct_id).toBe('test-distinct-id')
            expect(data.identity_distinct_id).toBeUndefined()
            expect(data.identity_hash).toBeUndefined()
        })

        it('getTickets should include widget_session_id in query params', async () => {
            await act(async () => {
                await manager.getTickets()
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/tickets') && c[0].method === 'GET'
            )
            expect(call).toBeDefined()
            const url = call[0].url as string
            expect(url).toContain('widget_session_id=test-widget-session-id')
            expect(url).not.toContain('identity_distinct_id')
            expect(url).not.toContain('identity_hash')
        })

        it('getMessages should include widget_session_id in query params', async () => {
            await act(async () => {
                await manager.getMessages('ticket-123')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/widget/messages/ticket-123') && c[0].method === 'GET'
            )
            const url = call[0].url as string
            expect(url).toContain('widget_session_id=test-widget-session-id')
            expect(url).not.toContain('identity_distinct_id')
            expect(url).not.toContain('identity_hash')
        })

        it('markAsRead should include widget_session_id in the body', async () => {
            await act(async () => {
                await manager.markAsRead('ticket-123')
            })

            const call = (mockPosthog._send_request as VitestMock).mock.calls.find(
                (c: any) => c[0].url?.includes('/read') && c[0].method === 'POST'
            )
            expect(call[0].data).toEqual({ widget_session_id: 'test-widget-session-id' })
        })
    })
})
