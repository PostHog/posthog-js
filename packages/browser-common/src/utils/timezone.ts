let cachedDateTimeFormat: typeof Intl.DateTimeFormat | undefined
let cachedResolvedOptions: typeof Intl.DateTimeFormat.prototype.resolvedOptions | undefined
let cachedTimezone: string | undefined
let hasCachedTimezone = false

// Intentionally cache the IANA timezone for the page lifetime to avoid per-capture
// Intl.DateTimeFormat allocations ($timezone_offset remains dynamic for DST changes).
// Checking Intl function references allows test mocks to invalidate the cache automatically.
export function getTimezone(): string | undefined {
    try {
        if (typeof Intl === 'undefined' || !Intl) {
            return undefined
        }
        const dateTimeFormat = Intl.DateTimeFormat
        const resolvedOptions = dateTimeFormat?.prototype?.resolvedOptions
        if (hasCachedTimezone && dateTimeFormat === cachedDateTimeFormat && resolvedOptions === cachedResolvedOptions) {
            return cachedTimezone
        }
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
        cachedDateTimeFormat = dateTimeFormat
        cachedResolvedOptions = resolvedOptions
        cachedTimezone = timezone
        hasCachedTimezone = true
        return timezone
    } catch {
        return undefined
    }
}
