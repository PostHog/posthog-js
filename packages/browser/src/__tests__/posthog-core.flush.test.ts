import { uuidv7 } from '@posthog/browser-common/utils/uuidv7'

import { PostHog } from '../posthog-core'
import { QueuedRequestWithOptions } from '../types'
import { createPosthogInstance } from './helpers/posthog-instance'

describe('flush()', () => {
    let instance: PostHog

    beforeEach(async () => {
        instance = await createPosthogInstance(uuidv7(), {
            api_host: 'https://test.com',
            token: 'testtoken',
            request_batching: true,
            // The helper drops every event by default; these tests need them queued.
            before_send: (event) => event,
        })
    })

    it('exists as a method on the browser client (parity with posthog-node)', () => {
        expect(typeof instance.flush).toBe('function')
    })

    it('resolves without throwing when nothing is queued', async () => {
        await expect(instance.flush()).resolves.toBeUndefined()
    })

    it('sends a queued event without waiting for the flush interval', async () => {
        const sendRequest = vi
            .spyOn(instance, '_send_retriable_request')
            .mockImplementation((options: QueuedRequestWithOptions) => options.onSettled?.())

        instance.capture('queued-event')
        expect(sendRequest).not.toHaveBeenCalled()

        await instance.flush()

        expect(sendRequest).toHaveBeenCalledTimes(1)
        const batch = sendRequest.mock.calls[0][0] as QueuedRequestWithOptions
        expect((batch.data as Record<string, any>[])[0].event).toBe('queued-event')
    })

    it('keeps capturing afterwards, unlike shutdown()', async () => {
        const sendRequest = vi
            .spyOn(instance, '_send_retriable_request')
            .mockImplementation((options: QueuedRequestWithOptions) => options.onSettled?.())

        instance.capture('before-flush')
        await instance.flush()
        sendRequest.mockClear()

        instance.capture('after-flush')
        await instance.flush()

        expect(sendRequest).toHaveBeenCalledTimes(1)
        const batch = sendRequest.mock.calls[0][0] as QueuedRequestWithOptions
        expect((batch.data as Record<string, any>[])[0].event).toBe('after-flush')
    })

    it('resolves when the send fails', async () => {
        vi.spyOn(instance, '_send_retriable_request').mockImplementation((options: QueuedRequestWithOptions) => {
            options.callback?.({ statusCode: 0 })
            options.onSettled?.()
        })

        instance.capture('failing-event')

        await expect(instance.flush()).resolves.toBeUndefined()
    })
})
