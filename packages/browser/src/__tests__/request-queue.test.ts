import { RequestQueue } from '../request-queue'
import { QueuedRequestWithOptions } from '../types'
import { createPosthogInstance } from './helpers/posthog-instance'

const EPOCH = 1_600_000_000

describe('RequestQueue', () => {
    describe('setting flush timeout', () => {
        const expectDeliveryAt = (queue: RequestQueue, interval: number) => {
            const send = vi.spyOn(queue as any, '_sendRequest').mockImplementation(() => {})
            queue.unload()
            send.mockClear()
            vi.useFakeTimers()
            try {
                queue.enqueue({ url: '/e', data: { event: 'interval-probe' } })
                queue.enable()
                vi.advanceTimersByTime(interval - 1)
                expect(send).not.toHaveBeenCalled()
                vi.advanceTimersByTime(1)
                expect(send).toHaveBeenCalledTimes(1)
                expect(send).toHaveBeenCalledWith(
                    expect.objectContaining({ url: '/e', data: [{ event: 'interval-probe' }] }),
                    undefined
                )
            } finally {
                queue.unload()
                send.mockRestore()
                vi.useRealTimers()
            }
        }

        it.each([
            ['explicit override', { flush_interval_ms: 1000 }, 1000],
            ['empty config', {}, 3000],
            ['omitted config', undefined, 3000],
            ['lower clamp', { flush_interval_ms: 249 }, 250],
            ['upper clamp', { flush_interval_ms: 5001 }, 5000],
        ] as const)('delivers at the configured interval: %s', (_, config, expected) => {
            const queue = new RequestQueue(vi.fn(), config)
            expect(queue['_flushTimeoutMs']).toBe(expected)
            expectDeliveryAt(queue, expected)
        })

        it('can be passed in from posthog config', async () => {
            const posthog = await createPosthogInstance('token', { request_queue_config: { flush_interval_ms: 1000 } })
            expect(posthog.config.request_queue_config.flush_interval_ms).toEqual(1000)
            expect(posthog['_requestQueue']['_flushTimeoutMs']).toEqual(1000)
            expectDeliveryAt(posthog['_requestQueue'], 1000)
        })
    })

    describe('with default config', () => {
        let sendRequest: (
            options: QueuedRequestWithOptions,
            transportOverride?: QueuedRequestWithOptions['transport']
        ) => void
        let queue: RequestQueue

        beforeEach(() => {
            sendRequest = vi.fn()
            queue = new RequestQueue(sendRequest, {})
            vi.useFakeTimers()
            vi.setSystemTime(EPOCH - 3000) // Running the timers will add 3 seconds
            vi.spyOn(console, 'warn').mockImplementation(() => {})
        })

        it('handles poll after enqueueing requests', () => {
            queue.enqueue({
                data: { event: 'foo', timestamp: EPOCH - 3000 },
                transport: 'XHR',
                url: '/e',
            })
            queue.enqueue({
                data: { event: '$identify', timestamp: EPOCH - 2000 },
                url: '/identify',
            })
            queue.enqueue({
                data: { event: 'bar', timestamp: EPOCH - 1000 },
                url: '/e',
            })
            queue.enqueue({
                data: { event: 'zeta', timestamp: EPOCH },
                url: '/e',
                batchKey: 'sessionRecording',
            })

            queue.enable()

            expect(sendRequest).toHaveBeenCalledTimes(0)

            vi.runOnlyPendingTimers()

            expect(sendRequest).toHaveBeenCalledTimes(3)
            expect(vi.mocked(sendRequest).mock.calls).toEqual([
                [
                    {
                        url: '/e',
                        data: [
                            { event: 'foo', timestamp: EPOCH - 3000 },
                            { event: 'bar', timestamp: EPOCH - 1000 },
                        ],
                        transport: 'XHR',
                    },
                    undefined,
                ],
                [
                    {
                        url: '/identify',
                        data: [{ event: '$identify', timestamp: EPOCH - 2000 }],
                    },
                    undefined,
                ],
                [
                    {
                        url: '/e',
                        data: [{ event: 'zeta', timestamp: EPOCH }],
                        batchKey: 'sessionRecording',
                    },
                    undefined,
                ],
            ])
        })

        it.each([true, false])(
            'notifies every batch callback when the first request has a callback: %s',
            (firstHasCallback) => {
                const first = vi.fn()
                const second = vi.fn()
                const otherBatch = vi.fn()
                queue.enqueue({
                    url: '/e',
                    data: { event: 'first' },
                    ...(firstHasCallback ? { callback: first, fireCallbackOnDrop: true } : {}),
                })
                queue.enqueue({ url: '/e', data: { event: 'second' }, callback: second })
                queue.enqueue({ url: '/s', data: { event: 'other-batch' }, callback: otherBatch })
                queue.enable()
                vi.advanceTimersByTime(3000)

                const batch = vi.mocked(sendRequest).mock.calls[0][0]
                expect(batch.data).toEqual([{ event: 'first' }, { event: 'second' }])
                expect(batch.fireCallbackOnDrop).toBeUndefined()
                expect(batch.callback).toBeDefined()
                const response = { statusCode: 200 }
                batch.callback!(response)
                expect(first).toHaveBeenCalledTimes(firstHasCallback ? 1 : 0)
                expect(second).toHaveBeenCalledTimes(1)
                expect(second).toHaveBeenCalledWith(response)
                expect(otherBatch).not.toHaveBeenCalled()
            }
        )

        it('does not merge requests that share a batch key but not a batch group', () => {
            queue.enqueue({
                data: { event: '$snapshot', timestamp: EPOCH - 2000 },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'session-one-window-one',
            })
            queue.enqueue({
                data: { event: '$snapshot', timestamp: EPOCH - 1000 },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'session-two-window-two',
            })
            queue.enqueue({
                data: { event: '$snapshot', timestamp: EPOCH },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'session-one-window-one',
            })

            queue.enable()
            vi.runOnlyPendingTimers()

            expect(vi.mocked(sendRequest).mock.calls.map(([req]) => [req.batchGroup, req.data?.length])).toEqual([
                ['session-one-window-one', 2],
                ['session-two-window-two', 1],
            ])
        })

        it('preserves event timestamps and leaves timestamp-free recording payloads unchanged', () => {
            const timestamp = new Date(EPOCH - 60_000)
            const event = { event: 'backdated', timestamp }
            const recording = { recording_payload: 'example' }
            queue.enqueue({ url: '/e', data: event })
            queue.enqueue({ url: '/s', data: recording })
            queue.enable()

            vi.runOnlyPendingTimers()

            expect(sendRequest).toHaveBeenNthCalledWith(
                1,
                { url: '/e', data: [{ event: 'backdated', timestamp }] },
                undefined
            )
            expect(sendRequest).toHaveBeenNthCalledWith(
                2,
                { url: '/s', data: [{ recording_payload: 'example' }] },
                undefined
            )
            expect(event.timestamp).toBe(timestamp)
            expect(event).not.toHaveProperty('offset')
            expect(recording).not.toHaveProperty('offset')
        })

        it('sends requests with the same batchKey but different batchGroup separately', () => {
            queue.enqueue({
                data: { event: 'a1', timestamp: EPOCH },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'a',
            })
            queue.enqueue({
                data: { event: 'a2', timestamp: EPOCH },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'a',
            })
            queue.enqueue({
                data: { event: 'b1', timestamp: EPOCH },
                url: '/s',
                batchKey: 'recordings',
                batchGroup: 'b',
            })

            queue.enable()
            vi.runOnlyPendingTimers()

            expect(vi.mocked(sendRequest).mock.calls).toEqual([
                [
                    {
                        url: '/s',
                        data: [
                            { event: 'a1', timestamp: EPOCH },
                            { event: 'a2', timestamp: EPOCH },
                        ],
                        batchKey: 'recordings',
                        batchGroup: 'a',
                    },
                    undefined,
                ],
                [
                    { url: '/s', data: [{ event: 'b1', timestamp: EPOCH }], batchKey: 'recordings', batchGroup: 'b' },
                    undefined,
                ],
            ])
        })

        it('handles unload', () => {
            const callback = vi.fn()
            queue.enqueue({ url: '/s', data: { recording_payload: 'example' } })
            queue.enqueue({
                url: '/e',
                data: { event: 'foo', timestamp: 1_610_000_000 },
                timestampMode: 'capture-body',
                callback,
            })
            queue.enqueue({ url: '/identify', data: { event: '$identify', timestamp: 1_620_000_000 } })
            queue.enqueue({
                url: '/e',
                data: { event: 'bar', timestamp: 1_630_000_000 },
                timestampMode: 'capture-body',
            })
            queue.unload()

            expect(sendRequest).toHaveBeenCalledTimes(3)
            expect(vi.mocked(sendRequest).mock.calls[0][0].callback).toBeUndefined()
            expect(sendRequest).toHaveBeenNthCalledWith(
                1,
                {
                    url: '/e',
                    timestampMode: 'capture-body',
                    data: [
                        { event: 'foo', timestamp: 1_610_000_000 },
                        { event: 'bar', timestamp: 1_630_000_000 },
                    ],
                },
                'sendBeacon'
            )

            expect(sendRequest).toHaveBeenNthCalledWith(
                2,
                {
                    url: '/s',
                    data: [{ recording_payload: 'example' }],
                },
                'sendBeacon'
            )
            expect(sendRequest).toHaveBeenNthCalledWith(
                3,
                {
                    url: '/identify',
                    data: [{ event: '$identify', timestamp: 1_620_000_000 }],
                },
                'sendBeacon'
            )
        })

        it.each([
            ['absolute', 'https://us.i.posthog.com/s/', 'https://us.i.posthog.com/e/'],
            ['rewritten', 'https://us.i.posthog.com/proxy/replay', 'https://us.i.posthog.com/proxy/events'],
        ])('sends events before recordings on unload with %s URLs', (_, recordingUrl, eventUrl) => {
            queue.enqueue({
                url: recordingUrl,
                data: { recording_payload: 'example' },
                timestampMode: 'body',
                batchKey: 'recordings',
            })
            queue.enqueue({
                url: eventUrl,
                data: { event: 'foo', timestamp: 1_610_000_000 },
                timestampMode: 'capture-body',
            })

            queue.unload()

            expect(sendRequest).toHaveBeenCalledTimes(2)
            expect(sendRequest).toHaveBeenNthCalledWith(
                1,
                {
                    url: eventUrl,
                    data: [{ event: 'foo', timestamp: 1_610_000_000 }],
                    timestampMode: 'capture-body',
                },
                'sendBeacon'
            )
            expect(sendRequest).toHaveBeenNthCalledWith(
                2,
                {
                    url: recordingUrl,
                    data: [{ recording_payload: 'example' }],
                    timestampMode: 'body',
                    batchKey: 'recordings',
                },
                'sendBeacon'
            )
        })

        it('flushes events before recordings through the normal path, keeping callbacks', () => {
            const callback = vi.fn()
            queue.enable()
            queue.enqueue({ url: '/s', data: { recording_payload: 'example' }, timestampMode: 'body' })
            queue.enqueue({ url: '/e', data: { event: 'foo' }, timestampMode: 'capture-body', callback })

            queue.flush()

            expect(vi.mocked(sendRequest).mock.calls).toEqual([
                [
                    {
                        url: '/e',
                        data: [{ event: 'foo' }],
                        timestampMode: 'capture-body',
                        preferSyncCompression: true,
                        callback: expect.any(Function),
                    },
                    undefined,
                ],
                [{ url: '/s', data: [{ recording_payload: 'example' }], timestampMode: 'body' }, undefined],
            ])
            const response = { statusCode: 200 }
            vi.mocked(sendRequest).mock.calls[0][0].callback!(response)
            expect(callback).toHaveBeenCalledWith(response)
        })

        it('keeps batching on the interval after a flush', () => {
            queue.enable()
            queue.enqueue({ url: '/e', data: { event: 'before' } })
            queue.flush()
            queue.enqueue({ url: '/e', data: { event: 'after' } })
            expect(sendRequest).toHaveBeenCalledTimes(1)

            vi.advanceTimersByTime(3000)

            expect(sendRequest).toHaveBeenCalledTimes(2)
            expect(sendRequest).toHaveBeenLastCalledWith({ url: '/e', data: [{ event: 'after' }] }, undefined)
        })

        it('holds the queue on flush until it is enabled', () => {
            queue.enqueue({ url: '/e', data: { event: 'foo' } })
            queue.flush()
            expect(sendRequest).not.toHaveBeenCalled()

            queue.enable()
            vi.advanceTimersByTime(3000)
            expect(sendRequest).toHaveBeenCalledTimes(1)
        })

        it('keeps flushing queued requests if one request throws', () => {
            sendRequest = vi.fn((req) => {
                if (req.url === '/e') {
                    throw new RangeError('Invalid string length')
                }
            })
            queue = new RequestQueue(sendRequest, {})
            queue.enqueue({ url: '/e', data: { event: 'foo', timestamp: EPOCH - 3000 } })
            queue.enqueue({ url: '/identify', data: { event: '$identify', timestamp: EPOCH - 2000 } })

            queue.enable()
            expect(() => vi.runOnlyPendingTimers()).not.toThrow()

            expect(sendRequest).toHaveBeenCalledTimes(2)

            queue.unload()
            expect(sendRequest).toHaveBeenCalledTimes(2)
        })

        it('keeps sending unload requests if one request throws', () => {
            sendRequest = vi.fn((req) => {
                if (req.url === '/e') {
                    throw new RangeError('Invalid string length')
                }
            })
            queue = new RequestQueue(sendRequest, {})
            queue.enqueue({ url: '/e', data: { event: 'foo', timestamp: EPOCH } })
            queue.enqueue({ url: '/s', data: { recording_payload: 'example' } })

            expect(() => queue.unload()).not.toThrow()

            expect(sendRequest).toHaveBeenCalledTimes(2)

            queue.unload()
            expect(sendRequest).toHaveBeenCalledTimes(2)
        })

        it('handles unload with batchKeys', () => {
            queue.enqueue({
                url: '/e',
                data: { event: 'foo', timestamp: 1_610_000_000 },
                timestampMode: 'capture-body',
                transport: 'XHR',
            })
            queue.enqueue({ url: '/identify', data: { event: '$identify', timestamp: 1_620_000_000 } })
            queue.enqueue({
                url: '/e',
                data: { event: 'bar', timestamp: 1_630_000_000 },
                timestampMode: 'capture-body',
            })
            queue.enqueue({
                url: '/e',
                data: { event: 'zeta', timestamp: 1_640_000_000 },
                timestampMode: 'capture-body',
                batchKey: 'sessionRecording',
            })

            queue.unload()

            expect(sendRequest).toHaveBeenCalledTimes(3)

            expect(sendRequest).toHaveBeenNthCalledWith(
                1,
                {
                    data: [
                        { event: 'foo', timestamp: 1610000000 },
                        { event: 'bar', timestamp: 1630000000 },
                    ],
                    timestampMode: 'capture-body',
                    transport: 'XHR',
                    url: '/e',
                },
                'sendBeacon'
            )
            expect(sendRequest).toHaveBeenNthCalledWith(
                2,
                {
                    timestampMode: 'capture-body',
                    batchKey: 'sessionRecording',
                    data: [{ event: 'zeta', timestamp: 1640000000 }],
                    url: '/e',
                },
                'sendBeacon'
            )
            expect(sendRequest).toHaveBeenNthCalledWith(
                3,
                {
                    data: [{ event: '$identify', timestamp: 1620000000 }],
                    url: '/identify',
                },
                'sendBeacon'
            )
        })

        it('discards pending requests and stops the flush timer without sending', () => {
            queue.enable()
            queue.enqueue({ url: '/e', data: { event: 'foo' } })
            queue.enqueue({ url: '/s', data: { event: '$snapshot' }, batchKey: 'recordings' })

            queue.discard()

            expect(queue['_queue']).toEqual([])
            expect(queue['_flushTimeout']).toBeUndefined()
            vi.advanceTimersByTime(10000)
            queue.flush()
            queue.unload()
            expect(sendRequest).not.toHaveBeenCalled()
        })

        it('stops remaining batches in a multi-batch drain when discard() is called mid-drain', () => {
            queue.enable()
            queue.enqueue({ url: '/e', data: { event: 'event-1' }, timestampMode: 'capture-body' })
            queue.enqueue({ url: '/s', data: { event: '$snapshot' }, batchKey: 'recordings' })

            sendRequest.mockImplementationOnce(() => {
                queue.discard()
            })

            queue.flush()
            expect(sendRequest).toHaveBeenCalledTimes(1)
            expect(sendRequest.mock.calls[0][0].url).toEqual('/e')

            sendRequest.mockClear()
            queue.enqueue({ url: '/e', data: { event: 'event-2' }, timestampMode: 'capture-body' })
            queue.enqueue({ url: '/s', data: { event: '$snapshot' }, batchKey: 'recordings' })

            sendRequest.mockImplementationOnce(() => {
                queue.discard()
            })

            queue.unload()
            expect(sendRequest).toHaveBeenCalledTimes(1)
            expect(sendRequest.mock.calls[0][0].url).toEqual('/e')
        })

        it('discards without sending when canFlush returns false on timer flush, flush(), or unload()', () => {
            let allowed = true
            const guardedQueue = new RequestQueue(sendRequest, {}, () => allowed)
            guardedQueue.enable()

            guardedQueue.enqueue({ url: '/e', data: { event: 'timer-dropped' } })
            allowed = false
            vi.advanceTimersByTime(3000)
            expect(sendRequest).not.toHaveBeenCalled()
            expect(guardedQueue['_queue']).toEqual([])

            allowed = true
            guardedQueue.enqueue({ url: '/e', data: { event: 'flush-dropped' } })
            allowed = false
            guardedQueue.flush()
            expect(sendRequest).not.toHaveBeenCalled()
            expect(guardedQueue['_queue']).toEqual([])

            allowed = true
            guardedQueue.enqueue({ url: '/e', data: { event: 'unload-dropped' } })
            allowed = false
            guardedQueue.unload()
            expect(sendRequest).not.toHaveBeenCalled()
            expect(guardedQueue['_queue']).toEqual([])
        })
    })
})
