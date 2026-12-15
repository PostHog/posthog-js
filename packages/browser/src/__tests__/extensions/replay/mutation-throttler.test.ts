import type { Mock as VitestMock } from 'vitest'
import { MutationThrottler } from '@posthog/browser-common/replay/mutation-throttler'
import {
    INCREMENTAL_SNAPSHOT_EVENT_TYPE,
    MUTATION_SOURCE_TYPE,
    estimateCompressedEventSize,
} from '@posthog/browser-common/replay/sessionrecording-utils'
import type { rrwebRecord } from '@posthog/browser-common/replay/rrweb'
import { vi } from 'vitest'
import type { eventWithTime, mutationData } from '@posthog/browser-common/replay/rrweb-types'

vi.useFakeTimers()

const makeEvent = (mutations: {
    adds?: mutationData['adds']
    removes?: mutationData['removes']
    attributes?: mutationData['attributes']
}): eventWithTime => ({
    type: INCREMENTAL_SNAPSHOT_EVENT_TYPE,
    data: {
        source: MUTATION_SOURCE_TYPE,
        adds: mutations?.adds || [],
        removes: mutations?.removes || [],
        attributes: mutations?.attributes || [],
        texts: [],
    },
    timestamp: 1,
})

describe('MutationThrottler', () => {
    const mockGetNode = vi.fn()
    const mockGetId = vi.fn()
    const rrwebMock: rrwebRecord = Object.assign(vi.fn<Parameters<rrwebRecord>, ReturnType<rrwebRecord>>(), {
        addCustomEvent: vi.fn(),
        takeFullSnapshot: vi.fn(),
        mirror: {
            getNode: mockGetNode,
            getId: mockGetId,
        },
    })

    let mutationThrottler: MutationThrottler
    let onBlockedNodeMock: (id: number, node: Node | null) => void
    let onDroppedAttributeMutationsMock: VitestMock

    beforeEach(() => {
        mockGetNode.mockReturnValueOnce({ nodeName: 'div' })
        mockGetId.mockReturnValueOnce(1)

        onBlockedNodeMock = vi.fn()
        onDroppedAttributeMutationsMock = vi.fn()
        mutationThrottler = new MutationThrottler(rrwebMock, {
            onBlockedNode: onBlockedNodeMock,
            onDroppedAttributeMutations: onDroppedAttributeMutationsMock,
        })
    })

    afterEach(() => {
        mutationThrottler.stop()
        vi.clearAllTimers()
        vi.clearAllMocks()
    })

    test('event is passed through unchanged when not throttled', () => {
        const event = makeEvent({})

        const result = mutationThrottler.throttleMutations(event)

        expect(result).toBe(event)
    })

    test('returns undefined if no mutations are left', () => {
        const event = makeEvent({ attributes: [{ id: 1, attributes: { a: 'ttribute' } }] })

        mutationThrottler['_rateLimiter']['_buckets'].set('1', { tokens: 0, lastAccess: Date.now() })

        const result = mutationThrottler.throttleMutations(event)

        expect(result).toBeUndefined()
    })

    test('returns event if _any_ adds are left', () => {
        const event = makeEvent({
            // TODO: add serializedNodeWithId type once https://github.com/rrweb-io/rrweb/pull/1593 merges
            adds: [{ parentId: 0, nextId: 0, node: {} as unknown as any }],
            attributes: [{ id: 1, attributes: { a: 'ttribute' } }],
        })

        mutationThrottler['_rateLimiter']['_buckets'].set('1', { tokens: 0, lastAccess: Date.now() })

        const result = mutationThrottler.throttleMutations(event)

        expect(result).toStrictEqual(
            makeEvent({
                // TODO: add serializedNodeWithId type once https://github.com/rrweb-io/rrweb/pull/1593 merges
                adds: [{ parentId: 0, nextId: 0, node: {} as unknown as any }],
                attributes: [],
            })
        )
    })

    test('returns event if _any_ removes are left', () => {
        const event = makeEvent({
            removes: [{ parentId: 0, id: 0 }],
            attributes: [{ id: 1, attributes: { a: 'ttribute' } }],
        })

        mutationThrottler['_rateLimiter']['_buckets'].set('1', { tokens: 0, lastAccess: Date.now() })

        const result = mutationThrottler.throttleMutations(event)

        expect(result).toStrictEqual(
            makeEvent({
                removes: [{ parentId: 0, id: 0 }],
                attributes: [],
            })
        )
    })

    test('reports dropped attribute mutations so the recorder can count them', () => {
        const event = makeEvent({ attributes: [{ id: 1, attributes: { a: 'ttribute' } }] })

        mutationThrottler['_rateLimiter']['_buckets'].set('1', { tokens: 0, lastAccess: Date.now() })

        mutationThrottler.throttleMutations(event)

        expect(onDroppedAttributeMutationsMock).toHaveBeenCalledWith(1)
    })

    test('does not report dropped mutations when nothing is throttled', () => {
        const event = makeEvent({ attributes: [{ id: 1, attributes: { a: 'ttribute' } }] })

        mutationThrottler.throttleMutations(event)

        expect(onDroppedAttributeMutationsMock).not.toHaveBeenCalled()
    })

    test('does not throttle non-mutation events', () => {
        const event = {
            type: 'other_event_type',
            data: {},
        }

        const result = mutationThrottler.throttleMutations(event as unknown as eventWithTime)

        expect(result).toBe(event)
    })

    describe('reset()', () => {
        test('clears the logged tracker', () => {
            // Populate the logged tracker
            mutationThrottler['_loggedTracker']['123'] = true
            mutationThrottler['_loggedTracker']['456'] = true

            expect(Object.keys(mutationThrottler['_loggedTracker'])).toHaveLength(2)

            mutationThrottler.reset()

            expect(Object.keys(mutationThrottler['_loggedTracker'])).toHaveLength(0)
        })
    })

    describe('stop()', () => {
        test('clears the rate limiter interval', () => {
            const stopSpy = vi.spyOn(mutationThrottler['_rateLimiter'], 'stop')

            mutationThrottler.stop()

            expect(stopSpy).toHaveBeenCalled()
        })

        test('clears the logged tracker', () => {
            // Populate the logged tracker
            mutationThrottler['_loggedTracker']['123'] = true
            mutationThrottler['_loggedTracker']['456'] = true

            expect(Object.keys(mutationThrottler['_loggedTracker'])).toHaveLength(2)

            mutationThrottler.stop()

            expect(Object.keys(mutationThrottler['_loggedTracker'])).toHaveLength(0)
        })
    })

    describe('byte budget', () => {
        let onDroppedOversizedMutation: VitestMock
        let requestFullSnapshot: VitestMock
        let throttler: MutationThrottler

        const eventOfRoughSize = (chars: number): eventWithTime =>
            makeEvent({ adds: [{ parentId: 1, nextId: null, node: { textContent: 'x'.repeat(chars) } } as any] })

        beforeEach(() => {
            onDroppedOversizedMutation = vi.fn()
            requestFullSnapshot = vi.fn()
            throttler = new MutationThrottler(rrwebMock, {
                bytesBucketSize: 1000,
                bytesRefillRate: 100,
                resyncIntervalMs: 10_000,
                onDroppedOversizedMutation,
                requestFullSnapshot,
            })
        })

        test.each([
            ['drops a mutation larger than the burst allowance', 2000, true],
            ['passes a mutation within the budget', 100, false],
        ])('%s', (_name, chars, expectDropped) => {
            const result = throttler.throttleMutations(eventOfRoughSize(chars))

            if (expectDropped) {
                expect(result).toBeUndefined()
                expect(onDroppedOversizedMutation).toHaveBeenCalledWith(expect.any(Number))
            } else {
                expect(result).toBeDefined()
                expect(onDroppedOversizedMutation).not.toHaveBeenCalled()
            }
        })

        const attachOfRoughSize = (chars: number): eventWithTime => {
            const attach = eventOfRoughSize(chars)
            ;(attach.data as Partial<mutationData> & { isAttachIframe?: true }).isAttachIframe = true
            return attach
        }

        const attachOfBytes = (bytes: number): eventWithTime =>
            attachOfRoughSize(bytes - estimateCompressedEventSize(attachOfRoughSize(0)))

        test('keeps an iframe attach event larger than the bucket', () => {
            const attach = attachOfBytes(1500)

            expect(throttler.throttleMutations(attach)).toBe(attach)
            expect(onDroppedOversizedMutation).not.toHaveBeenCalled()
        })

        describe('iframe attach events', () => {
            test('a stored-copy attach the size of the bucket does not block the fresh attach right after it', () => {
                const stored = attachOfBytes(1000)
                const fresh = attachOfBytes(1000)

                expect(throttler.throttleMutations(stored)).toBe(stored)
                expect(throttler.throttleMutations(fresh)).toBe(fresh)
                expect(onDroppedOversizedMutation).not.toHaveBeenCalled()
            })

            test('a flood of attach events is bounded to one extra bucket borrowed, then dropped until refill', () => {
                const results = Array.from({ length: 50 }, () => throttler.throttleMutations(attachOfBytes(400)))

                expect(results.filter(Boolean)).toHaveLength(5)
                expect(results.slice(0, 5).every(Boolean)).toBe(true)
                expect(throttler['_byteTokens']).toBe(0)
                expect(onDroppedOversizedMutation).toHaveBeenCalledTimes(45)

                vi.advanceTimersByTime(20_000)

                expect(throttler.throttleMutations(attachOfBytes(400))).toBeDefined()
            })

            test.each([
                ['passes when it exactly fits the balance plus one bucket', 2000, true],
                ['is dropped one byte past the balance plus one bucket', 2001, false],
            ])('an attach event %s', (_name, bytes, expectKept) => {
                const kept = throttler.throttleMutations(attachOfBytes(bytes))

                expect(Boolean(kept)).toBe(expectKept)
                expect(throttler['_byteTokens']).toBe(expectKept ? 0 : 1000)
            })

            test('an attach event is dropped when the allowance is spent and the shared balance is empty', () => {
                throttler['_byteTokens'] = 0
                throttler['_attachAllowance'] = 0

                expect(throttler.throttleMutations(attachOfRoughSize(0))).toBeUndefined()
                expect(onDroppedOversizedMutation).toHaveBeenCalledTimes(1)
            })

            test('an attach is dropped once the allowance is spent, then passes after a refill', () => {
                throttler.throttleMutations(attachOfBytes(1500))
                expect(throttler['_byteTokens']).toBe(0)
                expect(throttler.throttleMutations(attachOfBytes(600))).toBeUndefined()

                vi.advanceTimersByTime(60_000)

                expect(throttler.throttleMutations(attachOfBytes(600))).toBeDefined()
            })

            test('an attach larger than the balance plus one bucket is dropped and leaves the balance untouched', () => {
                expect(throttler.throttleMutations(attachOfBytes(200_000))).toBeUndefined()

                expect(onDroppedOversizedMutation).toHaveBeenCalledTimes(1)
                expect(throttler['_byteTokens']).toBe(1000)
                expect(throttler.throttleMutations(eventOfRoughSize(50))).toBeDefined()
            })

            test('a stored and fresh attach pair larger than the bucket keeps only the stored copy and resyncs', () => {
                const stored = attachOfBytes(1500)
                const fresh = attachOfBytes(1500)

                expect(throttler.throttleMutations(stored)).toBe(stored)
                expect(throttler.throttleMutations(fresh)).toBeUndefined()
                expect(throttler['_byteTokens']).toBe(0)

                vi.runOnlyPendingTimers()

                expect(requestFullSnapshot).toHaveBeenCalledTimes(1)
            })

            test('an attach borrow never takes the shared balance below zero, so host mutations recover on the normal refill', () => {
                expect(throttler.throttleMutations(attachOfBytes(1610))).toBeDefined()
                expect(throttler['_byteTokens']).toBeGreaterThanOrEqual(0)

                vi.advanceTimersByTime(2000)

                expect(throttler.throttleMutations(eventOfRoughSize(50))).toBeDefined()
                expect(throttler['_byteTokens']).toBeGreaterThanOrEqual(0)
            })

            test('reset() restores the attach allowance once per full snapshot', () => {
                expect(throttler.throttleMutations(attachOfBytes(2000))).toBeDefined()
                expect(throttler.throttleMutations(attachOfBytes(500))).toBeUndefined()

                throttler.reset()

                expect(throttler.throttleMutations(attachOfBytes(1000))).toBeDefined()
            })

            test('the balance left empty by an attach borrow refills toward the bucket size without exceeding it', () => {
                throttler.throttleMutations(attachOfBytes(1500))
                expect(throttler['_byteTokens']).toBe(0)

                vi.advanceTimersByTime(10 * 60_000)
                throttler.throttleMutations(eventOfRoughSize(10))

                expect(throttler['_byteTokens']).toBeLessThanOrEqual(1000)
                expect(throttler['_byteTokens']).toBeGreaterThan(500)
            })

            test('an attach event is charged to the budget, so ordinary mutations are dropped after it', () => {
                expect(throttler.throttleMutations(attachOfRoughSize(600))).toBeDefined()
                expect(throttler.throttleMutations(attachOfRoughSize(600))).toBeDefined()

                expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeUndefined()
            })

            test('attach events are not limited when the byte budget is disabled', () => {
                const unlimited = new MutationThrottler(rrwebMock, { bytesBucketSize: 0 })
                const attach = attachOfRoughSize(5000)

                expect(unlimited.throttleMutations(attach)).toBe(attach)
            })
        })

        test('drops once the sustained budget is exhausted and recovers after refill', () => {
            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeDefined()
            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeDefined()
            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeUndefined()

            vi.advanceTimersByTime(5000)

            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeDefined()
        })

        test('resyncs with a full snapshot even when the page goes quiet after a drop', () => {
            throttler.throttleMutations(eventOfRoughSize(2000))
            expect(requestFullSnapshot).not.toHaveBeenCalled()

            vi.runOnlyPendingTimers()

            expect(requestFullSnapshot).toHaveBeenCalledTimes(1)
        })

        test('requests at most one resync per interval while dropping continuously', () => {
            throttler.throttleMutations(eventOfRoughSize(2000))
            vi.runOnlyPendingTimers()
            expect(requestFullSnapshot).toHaveBeenCalledTimes(1)

            throttler.throttleMutations(eventOfRoughSize(2000))
            throttler.throttleMutations(eventOfRoughSize(2000))
            vi.advanceTimersByTime(1000)
            expect(requestFullSnapshot).toHaveBeenCalledTimes(1)

            vi.advanceTimersByTime(10_000)
            expect(requestFullSnapshot).toHaveBeenCalledTimes(2)
        })

        test('reset() does not refill the byte budget', () => {
            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeDefined()
            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeDefined()

            throttler.reset()

            expect(throttler.throttleMutations(eventOfRoughSize(300))).toBeUndefined()
        })

        test('reset() cancels a pending resync because a full snapshot just happened', () => {
            throttler.throttleMutations(eventOfRoughSize(2000))

            throttler.reset()
            vi.advanceTimersByTime(60_000)

            expect(requestFullSnapshot).not.toHaveBeenCalled()
        })

        test('a resync interval of 0 falls back to the default cooldown', () => {
            const zeroInterval = new MutationThrottler(rrwebMock, {
                bytesBucketSize: 1000,
                bytesRefillRate: 1,
                resyncIntervalMs: 0,
                requestFullSnapshot,
            })

            zeroInterval.throttleMutations(eventOfRoughSize(2000))
            vi.runOnlyPendingTimers()
            expect(requestFullSnapshot).toHaveBeenCalledTimes(1)

            zeroInterval.throttleMutations(eventOfRoughSize(2000))
            vi.advanceTimersByTime(10_000)
            expect(requestFullSnapshot).toHaveBeenCalledTimes(1)
        })

        test('a bucket size of 0 disables the byte budget', () => {
            const unlimited = new MutationThrottler(rrwebMock, { bytesBucketSize: 0 })

            expect(unlimited.throttleMutations(eventOfRoughSize(5000))).toBeDefined()
        })

        test('non-mutation events are not charged against the budget', () => {
            const nonMutation = {
                type: 999,
                data: { textContent: 'x'.repeat(5000) },
                timestamp: 1,
            } as unknown as eventWithTime

            expect(throttler.throttleMutations(nonMutation)).toBe(nonMutation)
            expect(throttler.throttleMutations(eventOfRoughSize(400))).toBeDefined()
        })
    })
})
