import { EventBuffer } from '../src/products/analytics/admission/event-buffer'
import { Lane } from '../src/products/analytics/delivery/lane'

const createLane = <E>(capacity = 10): Lane<E> => new Lane(new EventBuffer(capacity, () => {}))

describe('Lane', () => {
    it('retains admitted events until delivery is installed', async () => {
        const batches: string[][] = []
        const lane = createLane<string>()
        lane['_buffer'].enqueue('first')

        await lane.flush()
        expect(batches).toEqual([])

        lane.attach({
            async deliver(events) {
                batches.push([...events])
            },
        })
        await lane.flush()

        expect(batches).toEqual([['first']])
    })

    it('preserves FIFO order for admissions made during an active drain', async () => {
        let release: (() => void) | undefined
        const firstDelivery = new Promise<void>((resolve) => {
            release = resolve
        })
        const batches: string[][] = []
        const lane = createLane<string>()
        lane['_buffer'].enqueue('first')
        lane['_buffer'].enqueue('second')
        lane.attach({
            async deliver(events) {
                batches.push([...events])
                if (batches.length === 1) {
                    await firstDelivery
                }
            },
        })
        await Promise.resolve()
        lane['_buffer'].enqueue('third')

        expect(batches).toEqual([['first', 'second']])
        release?.()
        await lane.flush()

        expect(batches.flat()).toEqual(['first', 'second', 'third'])
    })

    it('invalidates a staged batch when the queue is purged', async () => {
        const delivered: string[] = []
        const lane = createLane<string>()
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        lane['_buffer'].enqueue('private')

        lane['_buffer'].purge()
        await lane.flush()

        expect(delivered).toEqual([])
    })

    it('drops the oldest event when its count bound is reached', async () => {
        const drops: number[] = []
        const delivered: string[] = []
        const lane = new Lane<string>(new EventBuffer<string>(2, (count) => drops.push(count)))
        lane['_buffer'].enqueue('oldest')
        lane['_buffer'].enqueue('middle')
        lane['_buffer'].enqueue('newest')
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })

        await lane.flush()

        expect(delivered).toEqual(['middle', 'newest'])
        expect(drops).toEqual([1])
    })

    it('admits the exact byte boundary and rejects an oversized event without evicting valid work', async () => {
        const drops: Array<[number, number | undefined, string | undefined]> = []
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(10, (total, count, reason) => drops.push([total, count, reason]), 10)
        )

        expect(lane['_buffer'].enqueue('exact', 10)).toBe(true)
        expect(lane['_buffer'].enqueue('oversized', 11)).toBe(false)
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        await lane.flush()

        expect(delivered).toEqual(['exact'])
        expect(drops).toEqual([[1, 1, 'oversized']])
    })

    it('evicts an oldest byte prefix and reports multiple victims once', async () => {
        const drops: Array<[number, number | undefined, string | undefined]> = []
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(10, (total, count, reason) => drops.push([total, count, reason]), 10)
        )
        lane['_buffer'].enqueue('first', 4)
        lane['_buffer'].enqueue('second', 4)

        expect(lane['_buffer'].enqueue('newest', 7)).toBe(true)
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        await lane.flush()

        expect(delivered).toEqual(['newest'])
        expect(drops).toEqual([[2, 2, 'overflow']])
    })

    it('expires strictly after the age boundary using admission time', async () => {
        let now = 0
        const drops: string[] = []
        const delivered: string[] = []
        const lane = new Lane<{ name: string; timestamp: number }>(
            new EventBuffer<{ name: string; timestamp: number }>(
                10,
                (_total, _count, reason) => drops.push(reason ?? ''),
                100,
                100,
                () => now
            )
        )
        lane['_buffer'].enqueue({ name: 'old', timestamp: Number.MAX_SAFE_INTEGER }, 1)
        now = 100
        await lane.flush()
        expect(lane['_buffer']._queue).toHaveLength(1)

        now = 101
        await lane.flush()
        lane.attach({
            async deliver(events) {
                delivered.push(...events.map(({ name }) => name))
            },
        })
        await lane.flush()

        expect(delivered).toEqual([])
        expect(drops).toEqual(['expired'])
    })

    it('expires queued work at enqueue and install without a timer', async () => {
        let now = 0
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(
                10,
                () => {},
                100,
                100,
                () => now
            )
        )
        lane['_buffer'].enqueue('expired-on-enqueue', 1)
        now = 101
        lane['_buffer'].enqueue('current', 1)
        now = 202
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        await lane.flush()

        expect(delivered).toEqual([])
    })

    it('expires work before the next drain and resolves its flush barrier', async () => {
        let now = 0
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(
                10,
                () => {},
                100,
                100,
                () => now
            )
        )
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        lane['_buffer'].enqueue('staged', 1)
        const flush = lane.flush()
        now = 101
        await lane.flush()
        await flush

        expect(delivered).toEqual([])
    })

    it('counts active bytes and rejects a new event without evicting queued work', async () => {
        let release: (() => void) | undefined
        const stalled = new Promise<void>((resolve) => {
            release = resolve
        })
        const drops: string[] = []
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(10, (_total, _count, reason) => drops.push(reason ?? ''), 10)
        )
        lane.attach({
            batchSize: 1,
            async deliver(events) {
                delivered.push(...events)
                if (events[0] === 'active') {
                    await stalled
                }
            },
        })
        lane['_buffer'].enqueue('active', 8)
        await Promise.resolve()
        lane['_buffer'].enqueue('queued', 2)

        expect(lane['_buffer'].enqueue('rejected', 3)).toBe(false)
        release?.()
        await lane.flush()

        expect(delivered).toEqual(['active', 'queued'])
        expect(drops).toEqual(['overflow'])
    })

    it('expires a retry and preserves newer queued work', async () => {
        let now = 0
        let finish: ((result: { retry: readonly string[] }) => void) | undefined
        const pending = new Promise<{ retry: readonly string[] }>((resolve) => {
            finish = resolve
        })
        const drops: string[] = []
        const delivered: string[] = []
        const lane = new Lane<string>(
            new EventBuffer<string>(
                2,
                (_total, _count, reason) => drops.push(reason ?? ''),
                10,
                100,
                () => now
            )
        )
        lane.attach({
            batchSize: 1,
            flushAt: 100,
            async deliver(events) {
                if (events[0] === 'retry') {
                    return pending
                }
                delivered.push(...events)
            },
        })
        lane['_buffer'].enqueue('retry', 6)
        const firstFlush = lane.flush()
        await Promise.resolve()
        now = 50
        lane['_buffer'].enqueue('newer', 4)
        now = 101
        finish?.({ retry: ['retry'] })
        await firstFlush
        await Promise.resolve()
        await lane.flush()

        expect(delivered).toEqual(['newer'])
        expect(drops).toContain('expired')
    })

    it('retains only unexpired retry entries for a later drive', async () => {
        let now = 0
        let finish: ((result: { retry: readonly string[] }) => void) | undefined
        const pending = new Promise<{ retry: readonly string[] }>((resolve) => {
            finish = resolve
        })
        const delivered: string[] = []
        let calls = 0
        const lane = new Lane<string>(
            new EventBuffer<string>(
                3,
                () => {},
                10,
                100,
                () => now
            )
        )
        lane['_buffer'].enqueue('expired', 1)
        now = 50
        lane['_buffer'].enqueue('retained', 1)
        lane.attach({
            batchSize: 2,
            async deliver(events) {
                if (calls++ === 0) {
                    return pending
                }
                delivered.push(...events)
            },
        })
        const flush = lane.flush()
        await Promise.resolve()

        now = 101
        finish?.({ retry: ['expired', 'retained'] })
        await flush
        expect(delivered).toEqual([])

        await new Promise((resolve) => globalThis.setTimeout(resolve, 0))
        await lane.flush()
        expect(delivered).toEqual(['retained'])
    })

    it('does not revive a retained retry when expiry reporting purges the lane', async () => {
        let now = 0
        let finish: ((result: { retry: readonly string[] }) => void) | undefined
        const pending = new Promise<{ retry: readonly string[] }>((resolve) => {
            finish = resolve
        })
        const lane = new Lane<string>(
            new EventBuffer<string>(
                3,
                (_total, _count, reason) => {
                    if (reason === 'expired') {
                        lane['_buffer'].purge()
                    }
                },
                10,
                100,
                () => now
            )
        )
        lane['_buffer'].enqueue('expired', 1)
        now = 50
        lane['_buffer'].enqueue('retained', 1)
        lane.attach({
            batchSize: 2,
            async deliver() {
                return pending
            },
        })

        now = 101
        finish?.({ retry: ['expired', 'retained'] })
        await Promise.resolve()
        await lane.flush()

        expect(lane['_buffer'].hasPending()).toBe(false)
    })

    it('preserves retry multiplicity when active entries share the same value', async () => {
        const delivered: string[] = []
        let calls = 0
        const lane = createLane<string>(3)
        lane.attach({
            batchSize: 2,
            async deliver(events) {
                if (calls++ === 0) {
                    return { retry: [events[0]!] }
                }
                delivered.push(...events)
            },
        })
        lane['_buffer'].enqueue('same')
        lane['_buffer'].enqueue('same')

        await lane.flush()
        expect(delivered).toEqual([])
        await lane.flush()

        expect(delivered).toEqual(['same'])
    })

    it('makes an ignored active delivery terminal for purge barriers and accounting', async () => {
        let release: (() => void) | undefined
        const stalled = new Promise<void>((resolve) => {
            release = resolve
        })
        const lane = new Lane<string>(new EventBuffer<string>(2, () => {}, 10))
        lane.attach({
            async deliver() {
                await stalled
            },
        })
        lane['_buffer'].enqueue('active', 8)
        await Promise.resolve()
        const flush = lane.flush()

        lane['_buffer'].purge()
        await expect(flush).resolves.toBeUndefined()
        expect(lane['_buffer']._activeBytes).toBe(0)

        release?.()
        await lane.dispose()
    })

    it('resets queued byte state on purge and disposal', async () => {
        const lane = new Lane<string>(new EventBuffer<string>(10, () => {}, 10))
        lane['_buffer'].enqueue('queued', 8)
        lane['_buffer'].purge()
        expect(lane['_buffer']._queuedBytes).toBe(0)
        expect(lane['_buffer'].enqueue('replacement', 10)).toBe(true)

        await lane.dispose()

        expect(lane['_buffer']._queuedBytes).toBe(0)
        expect(lane['_buffer']._activeBytes).toBe(0)
        expect(lane['_buffer'].enqueue('disposed', 1)).toBe(false)
    })

    it('clears active byte state when disposal finishes an in-flight delivery', async () => {
        let release: (() => void) | undefined
        const stalled = new Promise<void>((resolve) => {
            release = resolve
        })
        const lane = new Lane<string>(new EventBuffer<string>(10, () => {}, 10))
        lane.attach({
            async deliver() {
                await stalled
            },
        })
        lane['_buffer'].enqueue('active', 8)
        await Promise.resolve()
        expect(lane['_buffer']._activeBytes).toBe(8)

        const disposal = lane.dispose()
        release?.()
        await disposal

        expect(lane['_buffer']._queuedBytes).toBe(0)
        expect(lane['_buffer']._activeBytes).toBe(0)
    })

    it('contains throwing clocks and drop reporters', () => {
        const lane = new Lane<string>(
            new EventBuffer<string>(
                1,
                () => {
                    throw new Error('reporter failed')
                },
                1,
                1,
                () => {
                    throw new Error('clock failed')
                }
            )
        )

        expect(() => lane['_buffer'].enqueue('first', 1)).not.toThrow()
        expect(() => lane['_buffer'].enqueue('oversized', 2)).not.toThrow()
    })

    it('keeps completion bookkeeping bounded while a stalled drain overflows repeatedly', async () => {
        let release: (() => void) | undefined
        const stalled = new Promise<void>((resolve) => {
            release = resolve
        })
        const delivered: string[] = []
        const lane = createLane<string>(1)
        lane['_buffer'].enqueue('active')
        lane.attach({
            batchSize: 1,
            async deliver(events) {
                delivered.push(...events)
                if (events[0] === 'active') {
                    await stalled
                }
            },
        })
        await Promise.resolve()

        for (let index = 0; index < 10_000; index++) {
            lane['_buffer'].enqueue(String(index))
        }

        expect((lane as unknown as { _settledId: number })._settledId).toBe(0)
        expect(Object.values(lane).some((value) => value instanceof Set)).toBe(false)
        const flush = lane.flush()
        release?.()
        await flush

        expect(delivered).toEqual(['active', '9999'])
    })

    it('flushes only through work admitted before the flush barrier', async () => {
        let releaseFirst: (() => void) | undefined
        let releaseSecond: (() => void) | undefined
        const first = new Promise<void>((resolve) => {
            releaseFirst = resolve
        })
        const second = new Promise<void>((resolve) => {
            releaseSecond = resolve
        })
        let calls = 0
        const lane = createLane<string>()
        lane.attach({
            batchSize: 1,
            async deliver() {
                await (++calls === 1 ? first : second)
            },
        })
        lane['_buffer'].enqueue('before')
        const flush = lane.flush()
        await Promise.resolve()
        lane['_buffer'].enqueue('after')

        releaseFirst?.()
        await flush

        expect(calls).toBeGreaterThanOrEqual(1)
        releaseSecond?.()
        await lane.flush()
    })

    it('purges queued work and ignores admissions after disposal', async () => {
        const delivered: string[] = []
        const lane = createLane<string>()
        lane['_buffer'].enqueue('purged')
        lane['_buffer'].purge()
        lane.attach({
            async deliver(events) {
                delivered.push(...events)
            },
        })
        await lane.dispose()
        lane['_buffer'].enqueue('disposed')
        await lane.flush()

        expect(delivered).toEqual([])
    })

    it('starts delivery at the configured count threshold', async () => {
        const batches: string[][] = []
        const lane = createLane<string>()
        lane.attach({
            flushAt: 3,
            flushInterval: 0,
            async deliver(events) {
                batches.push([...events])
            },
        })

        lane['_buffer'].enqueue('first')
        lane['_buffer'].enqueue('second')
        await Promise.resolve()
        expect(batches).toEqual([])

        lane['_buffer'].enqueue('third')
        await lane.flush()
        expect(batches).toEqual([['first', 'second', 'third']])
    })

    it('starts delivery when the configured interval elapses', async () => {
        vi.useFakeTimers()
        try {
            const batches: string[][] = []
            const lane = createLane<string>()
            lane.attach({
                flushAt: 3,
                flushInterval: 100,
                async deliver(events) {
                    batches.push([...events])
                },
            })
            lane['_buffer'].enqueue('first')

            await vi.advanceTimersByTimeAsync(99)
            expect(batches).toEqual([])
            await vi.advanceTimersByTimeAsync(1)
            expect(batches).toEqual([['first']])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('measures interval delivery from admission across active work and late installation', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            let release: (() => void) | undefined
            const stalled = new Promise<void>((resolve) => {
                release = resolve
            })
            const batches: string[][] = []
            const lane = createLane<string>()
            lane.attach({
                batchSize: 1,
                flushAt: 2,
                flushInterval: 100,
                async deliver(events) {
                    batches.push([...events])
                    if (events[0] === 'first') {
                        await stalled
                    }
                },
            })
            lane['_buffer'].enqueue('first')
            lane['_buffer'].enqueue('second')
            await vi.advanceTimersByTimeAsync(150)
            expect(batches).toEqual([['first']])

            release?.()
            await vi.advanceTimersByTimeAsync(0)
            expect(batches).toEqual([['first'], ['second']])
            await lane.dispose()

            const backlog: string[][] = []
            const late = createLane<string>()
            late['_buffer'].enqueue('waiting')
            await vi.advanceTimersByTimeAsync(100)
            late.attach({
                flushAt: 2,
                flushInterval: 100,
                async deliver(events) {
                    backlog.push([...events])
                },
            })
            await vi.advanceTimersByTimeAsync(0)
            expect(backlog).toEqual([['waiting']])
            await late.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('waits a fresh interval before automatically redriving retained work', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const batches: string[][] = []
            const lane = createLane<string>()
            lane.attach({
                flushAt: 1,
                flushInterval: 100,
                async deliver(events) {
                    batches.push([...events])
                    return batches.length === 1 ? { retry: events } : undefined
                },
            })
            lane['_buffer'].enqueue('retry')
            await lane.flush()
            await Promise.resolve()
            expect(batches).toEqual([['retry']])

            await vi.advanceTimersByTimeAsync(99)
            expect(batches).toEqual([['retry']])
            await vi.advanceTimersByTimeAsync(1)
            expect(batches).toEqual([['retry'], ['retry']])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('retains exhausted work without hot-looping and redrives it on the next flush', async () => {
        const batches: string[][] = []
        const lane = createLane<string>()
        lane.attach({
            flushAt: 1,
            flushInterval: 0,
            async deliver(events) {
                batches.push([...events])
                return batches.length === 1 ? { retry: events } : undefined
            },
        })
        lane['_buffer'].enqueue('retry')

        await lane.flush()
        expect(batches).toEqual([['retry']])
        await Promise.resolve()
        expect(batches).toEqual([['retry']])

        await lane.flush()
        expect(batches).toEqual([['retry'], ['retry']])
    })

    it('retries a failed batch with preserved state without merging newly enqueued events', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number; state: string | undefined }> = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 1,
                flushInterval: 0,
                maxAttempts: 4,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt, state: ctx.state })
                    if (ctx.attempt < 3 && events.includes('first')) {
                        return { retry: ['first'], delayMs: 1_000, state: ctx.state ?? 'req-1' }
                    }
                    return undefined
                },
            })

            lane['_buffer'].enqueue('first')
            await vi.advanceTimersByTimeAsync(0)
            expect(attempts).toEqual([{ events: ['first'], attempt: 1, state: undefined }])

            // New event arrives while 'first' is in backoff: must not merge into the retried batch.
            lane['_buffer'].enqueue('second')
            await vi.advanceTimersByTimeAsync(999)
            expect(attempts).toHaveLength(1)

            await vi.advanceTimersByTimeAsync(1)
            expect(attempts).toEqual([
                { events: ['first'], attempt: 1, state: undefined },
                { events: ['first'], attempt: 2, state: 'req-1' },
            ])

            await vi.advanceTimersByTimeAsync(1_000)
            expect(attempts).toEqual([
                { events: ['first'], attempt: 1, state: undefined },
                { events: ['first'], attempt: 2, state: 'req-1' },
                { events: ['first'], attempt: 3, state: 'req-1' },
                { events: ['second'], attempt: 1, state: undefined },
            ])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('retains a batch after maxAttempts exhaustion and starts a fresh batch on the next flush', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number; state: string | undefined }> = []
            let fail = true
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 10,
                flushInterval: 0,
                maxAttempts: 3,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt, state: ctx.state })
                    if (fail) {
                        return { retry: events, delayMs: 500, state: ctx.state ?? `req-${attempts.length}` }
                    }
                    return undefined
                },
            })

            lane['_buffer'].enqueue('first')
            const firstFlush = lane.flush()
            await vi.advanceTimersByTimeAsync(0)
            lane['_buffer'].enqueue('second')
            await vi.advanceTimersByTimeAsync(1_000)
            await firstFlush

            expect(attempts).toEqual([
                { events: ['first'], attempt: 1, state: undefined },
                { events: ['first'], attempt: 2, state: 'req-1' },
                { events: ['first'], attempt: 3, state: 'req-1' },
            ])
            expect(vi.getTimerCount()).toBe(0)

            fail = false
            await lane.flush()
            expect(attempts[3]).toEqual({ events: ['first', 'second'], attempt: 1, state: undefined })
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('preserves deferred events outside the retried batch and delivers them once the retry succeeds', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number; state: string | undefined }> = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 10,
                flushInterval: 0,
                maxAttempts: 4,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt, state: ctx.state })
                    if (ctx.attempt === 1 && events.length > 1) {
                        return {
                            retry: [events[0]!],
                            deferred: events.length - 1,
                            delayMs: 1_000,
                            state: 'req-a',
                        }
                    }
                    return undefined
                },
            })

            lane['_buffer'].enqueue('a')
            lane['_buffer'].enqueue('b')
            const flush = lane.flush()
            await vi.advanceTimersByTimeAsync(1_000)
            await flush

            expect(attempts).toEqual([
                { events: ['a', 'b'], attempt: 1, state: undefined },
                { events: ['a'], attempt: 2, state: 'req-a' },
                { events: ['b'], attempt: 1, state: undefined },
            ])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('wakes a held retry batch immediately on retryNow and includes it in teardown FIFO', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number; state: string | undefined }> = []
            const tornDown: string[][] = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 1,
                flushInterval: 0,
                maxAttempts: 4,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt, state: ctx.state })
                    if (attempts.length === 1) {
                        return { retry: events, delayMs: 10_000, state: 'req-1' }
                    }
                    return undefined
                },
                teardown(events) {
                    tornDown.push([...events])
                },
            })

            lane['_buffer'].enqueue('first')
            await vi.advanceTimersByTimeAsync(0)
            lane['_buffer'].enqueue('second')
            lane.teardown(1024)
            expect(tornDown).toEqual([['first', 'second']])

            lane.retryNow()
            await vi.advanceTimersByTimeAsync(0)
            expect(attempts).toEqual([
                { events: ['first'], attempt: 1, state: undefined },
                { events: ['first'], attempt: 2, state: 'req-1' },
                { events: ['second'], attempt: 1, state: undefined },
            ])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('drains deferred events after a retried batch succeeds without an explicit flush', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number }> = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 2,
                flushInterval: 0,
                maxAttempts: 4,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt })
                    if (ctx.attempt === 1 && events.length === 2) {
                        return { retry: [events[0]!], deferred: 1, delayMs: 1_000, state: 'req-a' }
                    }
                    return undefined
                },
            })

            lane['_buffer'].enqueue('a')
            lane['_buffer'].enqueue('b')
            await vi.advanceTimersByTimeAsync(0)
            expect(attempts).toEqual([{ events: ['a', 'b'], attempt: 1 }])

            await vi.advanceTimersByTimeAsync(1_000)
            expect(attempts).toEqual([
                { events: ['a', 'b'], attempt: 1 },
                { events: ['a'], attempt: 2 },
                { events: ['b'], attempt: 1 },
            ])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('clears a stale retry timer and reschedules when the held retry batch is discarded', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: string[][] = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 1,
                flushInterval: 1_000,
                maxAttempts: 4,
                async deliver(events) {
                    attempts.push([...events])
                    return events[0] === 'first' ? { retry: events, delayMs: 30_000, state: 'req-1' } : undefined
                },
            })

            lane['_buffer'].enqueue('first')
            await vi.advanceTimersByTimeAsync(0)
            lane['_buffer'].enqueue('second')
            expect(attempts).toEqual([['first']])

            lane['_buffer'].discardQueued('first')
            await vi.advanceTimersByTimeAsync(0)
            expect(attempts).toEqual([['first'], ['second']])
            expect(vi.getTimerCount()).toBe(0)
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('honors delayMs as a floor on post-exhaustion cooldown when flushInterval is positive', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: number[] = []
            const lane = new Lane<string, string>(new EventBuffer<string>(10, () => {}))
            lane.attach({
                flushAt: 20,
                flushInterval: 3_000,
                maxAttempts: 2,
                async deliver(events, ctx) {
                    attempts.push(Date.now())
                    return { retry: events, delayMs: 30_000, state: ctx.state ?? 'req-1' }
                },
            })

            lane['_buffer'].enqueue('a')
            void lane.flush()
            await vi.advanceTimersByTimeAsync(0)
            await vi.advanceTimersByTimeAsync(30_000)
            expect(attempts).toEqual([0, 30_000])

            await vi.advanceTimersByTimeAsync(29_999)
            expect(attempts).toEqual([0, 30_000])
            await vi.advanceTimersByTimeAsync(1)
            expect(attempts).toEqual([0, 30_000, 60_000])
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })

    it('starts a fresh batch when capacity eviction removes part of a held retry batch', async () => {
        vi.useFakeTimers({ now: 0 })
        try {
            const attempts: Array<{ events: string[]; attempt: number; state: string | undefined }> = []
            const lane = new Lane<string, string>(new EventBuffer<string>(3, () => {}))
            lane.attach({
                flushAt: 10,
                flushInterval: 0,
                maxAttempts: 4,
                async deliver(events, ctx) {
                    attempts.push({ events: [...events], attempt: ctx.attempt, state: ctx.state })
                    if (attempts.length === 1) {
                        return { retry: events, delayMs: 1_000, state: 'req-1' }
                    }
                    return undefined
                },
            })

            lane['_buffer'].enqueue('e1')
            lane['_buffer'].enqueue('e2')
            void lane.flush()
            await vi.advanceTimersByTimeAsync(0)
            expect(attempts).toEqual([{ events: ['e1', 'e2'], attempt: 1, state: undefined }])

            // Overflow capacity=3: evicts 'e1' while 'e2' remains queued.
            lane['_buffer'].enqueue('e3')
            lane['_buffer'].enqueue('e4')
            await lane.flush()

            expect(attempts[1]).toEqual({ events: ['e2', 'e3', 'e4'], attempt: 1, state: undefined })
            await lane.dispose()
        } finally {
            vi.useRealTimers()
        }
    })
})
