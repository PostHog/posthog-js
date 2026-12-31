export const parseRetryAfter = (response: Response | undefined): number | undefined => {
    const raw = response?.headers?.get?.('Retry-After')?.trim()
    if (!raw) return undefined
    if (/^\d+$/.test(raw)) {
        const milliseconds = Number(raw) * 1_000
        return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : undefined
    }
    const delay = Date.parse(raw) - Date.now()
    return delay > 0 ? delay : undefined
}

export const retryDelay = (
    attempt: number,
    initialDelayMs: number,
    maxBackoffMs: number,
    retryAfterMs?: number
): number => {
    const exponential = Math.min(initialDelayMs * 2 ** (attempt - 1), maxBackoffMs)
    const jittered = Math.min(maxBackoffMs, Math.ceil(exponential * (0.75 + 0.5 * Math.random())))
    return retryAfterMs === undefined ? jittered : Math.max(jittered, Math.min(retryAfterMs, maxBackoffMs))
}
