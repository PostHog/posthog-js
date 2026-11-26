import type { Mock } from 'vitest'
import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'
import { PostHog } from '../posthog-core'
import { RemoteConfig } from '../types'
import { assignableWindow } from '../utils/globals'
import { createPosthogInstance } from './helpers/posthog-instance'
import type { InAppMessage, InAppMessageRenderHandlers } from '../posthog-in-app-messages-types'

const message = (overrides: Partial<InAppMessage> = {}): InAppMessage => ({
    id: 'message-1',
    created_at: '2026-11-01T10:00:00Z',
    expires_at: null,
    shown_at: null,
    read_at: null,
    clicked_at: null,
    format: 'modal',
    pages: [{ title: 'Hello', buttons: [{ id: 'got-it', label: 'Got it', action: 'dismiss' }] }],
    attribution: {
        workflow_id: 'workflow-1',
        action_id: 'action-1',
        invocation_id: 'invocation-1',
        parent_run_id: 'run-1',
    },
    ...overrides,
})

describe('PostHogInAppMessages', () => {
    let instance: PostHog
    let sendRequest: Mock
    let fetchMock: Mock
    let render: Mock
    let close: Mock

    const enable = () =>
        instance.inAppMessages.onRemoteConfig({ ok: true, config: { inAppMessages: true } as RemoteConfig })
    const respond = (callIndex: number, json: unknown, statusCode = 200) =>
        sendRequest.mock.calls[callIndex][0].callback({ statusCode, json })
    const handlersForRender = (callIndex: number): InAppMessageRenderHandlers => render.mock.calls[callIndex][2]
    const postedBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

    beforeEach(async () => {
        instance = await createPosthogInstance(uuidv7(), { api_host: 'https://test.com' })
        sendRequest = vi.spyOn(instance, '_send_request').mockImplementation(() => {}) as unknown as Mock
        vi.spyOn(instance, 'capture')
        fetchMock = vi.fn().mockResolvedValue({ status: 200, ok: true })
        window.fetch = fetchMock
        close = vi.fn()
        render = vi.fn(() => ({ close }))
        assignableWindow.__PosthogExtensions__ = {
            ...assignableWindow.__PosthogExtensions__,
            renderInAppMessage: render,
        }
    })

    afterEach(() => {
        vi.restoreAllMocks()
        delete assignableWindow.__PosthogExtensions__?.renderInAppMessage
    })

    it('fetches only after remote config turns it on, and shares a fetch that is in flight', async () => {
        instance.inAppMessages.onRemoteConfig({ ok: true, config: {} as RemoteConfig })
        expect(sendRequest).not.toHaveBeenCalled()

        enable()
        const reloaded = instance.inAppMessages.reload()

        expect(sendRequest).toHaveBeenCalledTimes(1)
        expect(sendRequest.mock.calls[0][0]).toMatchObject({
            method: 'GET',
            url: `https://test.com/api/in_app_messages/?token=${instance.config.token}&distinct_id=${encodeURIComponent(instance.get_distinct_id())}`,
        })

        respond(0, { messages: [message({ placement: 'inbox' })] })

        await expect(reloaded).resolves.toEqual([message({ placement: 'inbox' })])
        expect(instance.inAppMessages.getMessages()).toEqual([message({ placement: 'inbox' })])
    })

    it('pops up one message at a time, newest first, and never the same one twice', () => {
        const messages = [
            message({ id: 'newer', created_at: '2026-11-02T10:00:00Z' }),
            message({ id: 'older', format: 'banner' }),
        ]
        enable()
        respond(0, { messages })

        expect(render).toHaveBeenCalledTimes(1)
        expect(render.mock.calls[0][1].id).toBe('newer')

        // A fetch while a popup is open queues the rest instead of stacking them.
        void instance.inAppMessages.reload()
        respond(1, { messages })
        expect(render).toHaveBeenCalledTimes(1)

        handlersForRender(0).onDismiss()

        expect(close).toHaveBeenCalledTimes(1)
        expect(render).toHaveBeenCalledTimes(2)
        expect(render.mock.calls[1][1].id).toBe('older')

        handlersForRender(1).onDismiss()
        // The server has not recorded either as shown yet, but this device already showed both.
        void instance.inAppMessages.reload()
        respond(2, { messages })

        expect(render).toHaveBeenCalledTimes(2)
    })

    it('captures and posts shown, clicked and dismissed with the message attribution', async () => {
        enable()
        respond(0, { messages: [message()] })
        handlersForRender(0).onButtonClick({ id: 'got-it', label: 'Got it', action: 'dismiss' })
        await flush()

        const attribution = {
            $in_app_message_id: 'message-1',
            $in_app_message_format: 'modal',
            $in_app_workflow_id: 'workflow-1',
            $in_app_action_id: 'action-1',
            $in_app_invocation_id: 'invocation-1',
            $in_app_parent_run_id: 'run-1',
        }
        expect(instance.capture).toHaveBeenCalledWith('$in_app_message_shown', attribution)
        expect(instance.capture).toHaveBeenCalledWith('$in_app_message_clicked', {
            ...attribution,
            $in_app_button_id: 'got-it',
            $in_app_button_action: 'dismiss',
        })
        expect(close).toHaveBeenCalled()

        expect(fetchMock.mock.calls[0][0]).toBe('https://test.com/api/in_app_messages/events/')
        expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'text/plain' } })
        const base = { token: instance.config.token, distinct_id: instance.get_distinct_id(), message_id: 'message-1' }
        expect(postedBodies()).toEqual([
            { ...base, event: 'shown' },
            { ...base, event: 'clicked' },
            { ...base, event: 'dismissed' },
        ])
    })

    it('lets an onMessage callback draw the message instead of the built-in renderer', () => {
        const onMessage = vi.fn(() => false)
        instance.inAppMessages.onMessage(onMessage)
        enable()
        respond(0, { messages: [message()] })

        expect(onMessage).toHaveBeenCalledWith(message())
        expect(render).not.toHaveBeenCalled()
        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('stops asking after the server requires an identity token, and sends one once it is set', () => {
        enable()
        respond(0, { messages: [], identity_required: true })

        // A navigation well after the last fetch would normally fetch again.
        vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 1000)
        window.history.pushState({}, '', '/another-page')
        window.dispatchEvent(new Event('popstate'))
        expect(sendRequest).toHaveBeenCalledTimes(1)

        instance.inAppMessages.setIdentityToken('header.payload.signature')

        expect(sendRequest).toHaveBeenCalledTimes(2)
        expect(sendRequest.mock.calls[1][0].url).toContain('&identity_token=header.payload.signature')
    })
})
