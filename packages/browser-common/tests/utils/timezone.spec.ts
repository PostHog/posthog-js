import { getTimezone } from '../../src/utils/timezone'

describe('getTimezone', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    it('caches resolved timezone across repeated calls and avoids redundant Intl.DateTimeFormat calls', () => {
        const resolvedOptionsSpy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
            timeZone: 'America/New_York',
        } as Intl.ResolvedDateTimeFormatOptions)
        const dtfSpy = vi.spyOn(Intl, 'DateTimeFormat')

        expect(getTimezone()).toBe('America/New_York')
        expect(getTimezone()).toBe('America/New_York')
        expect(getTimezone()).toBe('America/New_York')

        expect(dtfSpy).toHaveBeenCalledTimes(1)
        expect(resolvedOptionsSpy).toHaveBeenCalledTimes(1)
    })

    it('invalidates the cache when Intl.DateTimeFormat.prototype.resolvedOptions is replaced', () => {
        const firstSpy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
            timeZone: 'Pacific/Auckland',
        } as Intl.ResolvedDateTimeFormatOptions)
        expect(getTimezone()).toBe('Pacific/Auckland')
        expect(firstSpy).toHaveBeenCalledTimes(1)

        firstSpy.mockRestore()

        const secondSpy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
            timeZone: 'Europe/Berlin',
        } as Intl.ResolvedDateTimeFormatOptions)
        expect(getTimezone()).toBe('Europe/Berlin')
        expect(getTimezone()).toBe('Europe/Berlin')
        expect(secondSpy).toHaveBeenCalledTimes(1)
    })

    it('returns undefined when Intl.DateTimeFormat throws and recovers on a subsequent working call', () => {
        const dtfSpy = vi
            .spyOn(Intl, 'DateTimeFormat')
            .mockImplementationOnce(() => {
                throw new Error('Intl unavailable')
            })
            .mockImplementation(
                () =>
                    ({
                        resolvedOptions: () => ({ timeZone: 'Asia/Tokyo' }),
                    }) as unknown as Intl.DateTimeFormat
            )

        expect(getTimezone()).toBeUndefined()
        expect(getTimezone()).toBe('Asia/Tokyo')
        expect(getTimezone()).toBe('Asia/Tokyo')
        expect(dtfSpy).toHaveBeenCalledTimes(2)
    })

    it('returns undefined when Intl is unavailable and recovers once restored', () => {
        vi.stubGlobal('Intl', undefined)
        expect(getTimezone()).toBeUndefined()

        vi.unstubAllGlobals()
        const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
            timeZone: 'UTC',
        } as Intl.ResolvedDateTimeFormatOptions)
        expect(getTimezone()).toBe('UTC')
        expect(spy).toHaveBeenCalledTimes(1)
    })
})
