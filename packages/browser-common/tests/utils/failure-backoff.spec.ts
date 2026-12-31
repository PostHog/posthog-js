import { FailureBackoff } from '../../src/utils/failure-backoff'

describe('FailureBackoff', () => {
    let backoff: FailureBackoff<string>

    beforeEach(() => {
        vi.useFakeTimers()
        backoff = new FailureBackoff(1000, 5000)
    })

    afterEach(() => vi.useRealTimers())

    const expectToWait = (ms: number, waitMs?: number) => {
        vi.advanceTimersByTime(ms - 1)
        expect(backoff.isWaiting(waitMs)).toBe(true)
        vi.advanceTimersByTime(1)
        expect(backoff.isWaiting(waitMs)).toBe(false)
    }

    it('does not wait before anything fails', () => {
        expect(backoff.isWaiting()).toBe(false)
        expect(backoff.isWaiting(5000)).toBe(false)
        expect(backoff.lastFailure).toBeUndefined()
    })

    it('doubles the wait with each failure in a row, up to the longest', () => {
        for (const wait of [1000, 2000, 4000, 5000, 5000]) {
            backoff.fail('failed')
            expectToWait(wait)
        }
    })

    it('waits a fixed time when given one, however many failures there were', () => {
        backoff.fail('failed')
        backoff.fail('failed')
        expectToWait(3000, 3000)
    })

    it('keeps the latest failure after the wait, until a reset', () => {
        backoff.fail('first')
        backoff.fail('second')
        vi.advanceTimersByTime(60_000)
        expect(backoff.lastFailure).toBe('second')

        backoff.reset()
        expect(backoff.lastFailure).toBeUndefined()
    })

    it('starts from the shortest wait again after a reset', () => {
        backoff.fail('failed')
        backoff.fail('failed')
        backoff.reset()
        expect(backoff.isWaiting()).toBe(false)

        backoff.fail('failed')
        expectToWait(1000)
    })

    it.each([undefined, 5000])('stops waiting when the clock moves back (wait: %s)', (waitMs) => {
        backoff.fail('failed')
        vi.setSystemTime(Date.now() - 60_000)
        expect(backoff.isWaiting(waitMs)).toBe(false)
    })
})
