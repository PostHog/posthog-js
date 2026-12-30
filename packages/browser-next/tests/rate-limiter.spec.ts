import { ClientRateLimiter } from '../src/products/analytics/admission/rate-limiter'

describe('ClientRateLimiter', () => {
    it('admits the burst, reports one transition, and refills fractionally', () => {
        let now = 0
        const limiter = new ClientRateLimiter(10, 100, () => now)

        for (let index = 0; index < 100; index++) {
            expect(limiter.consume()).toEqual({ allowed: true })
        }
        expect(limiter.consume()).toEqual({ allowed: false, reportDropped: 1 })
        limiter.reported()
        expect(limiter.consume()).toEqual({ allowed: false })

        now = 100
        expect(limiter.consume()).toEqual({ allowed: true })
        expect(limiter.consume()).toEqual({ allowed: false, reportDropped: 2 })
    })

    it('keeps refilling by default when the system clock moves back', () => {
        vi.useFakeTimers({ now: 7_200_000, toFake: ['Date', 'performance'] })
        try {
            const limiter = new ClientRateLimiter(1, 2)
            limiter.consume()
            limiter.consume()

            vi.setSystemTime(3_600_000)
            expect(limiter.wouldLimit).toBe(true)
            expect(limiter.consume().allowed).toBe(false)

            vi.advanceTimersByTime(1_000)
            expect(limiter.wouldLimit).toBe(false)
            expect(limiter.consume().allowed).toBe(true)
            expect(limiter.consume().allowed).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    it('refills from the system clock when performance.now is missing', () => {
        vi.stubGlobal('performance', {})
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
        try {
            const limiter = new ClientRateLimiter(1, 1)
            limiter.consume()
            expect(limiter.consume().allowed).toBe(false)

            now.mockReturnValue(2_000)
            expect(limiter.consume().allowed).toBe(true)
        } finally {
            now.mockRestore()
            vi.unstubAllGlobals()
        }
    })

    it('keeps the tokens it holds when the clock moves back', () => {
        let now = 200_000
        const limiter = new ClientRateLimiter(1, 2, () => now)
        limiter.consume()

        now -= 143_000
        expect(limiter.consume().allowed).toBe(true)
        expect(limiter.consume().allowed).toBe(false)
    })

    it('does not refill until the clock passes the latest instant it has seen', () => {
        let now = 20_000
        const limiter = new ClientRateLimiter(1, 2, () => now)
        limiter.consume()
        limiter.consume()

        now -= 10_000
        expect(limiter.wouldLimit).toBe(true)
        expect(limiter.consume().allowed).toBe(false)

        now += 10_000
        expect(limiter.consume().allowed).toBe(false)

        now += 1_000
        expect(limiter.consume().allowed).toBe(true)
    })

    it('contains hostile and backward clocks', () => {
        let now = 1_000
        let throws = false
        const limiter = new ClientRateLimiter(1, 1, () => {
            if (throws) {
                throw new Error('clock failed')
            }
            return now
        })

        expect(limiter.consume()).toEqual({ allowed: true })
        now = 0
        expect(limiter.consume()).toMatchObject({ allowed: false })
        throws = true
        expect(() => limiter.consume()).not.toThrow()
    })
})
