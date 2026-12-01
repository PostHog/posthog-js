export function urlMatchesHeatmapAllowlistPattern(url: string, pattern: string): boolean {
    const segments = pattern.split('*')
    if (segments.length === 1) {
        return url === pattern
    }
    const first = segments[0]
    const last = segments[segments.length - 1]
    if (url.length < first.length + last.length || url.indexOf(first) !== 0) {
        return false
    }
    const end = url.length - last.length
    if (url.slice(end) !== last) {
        return false
    }
    let position = first.length
    for (let i = 1; i < segments.length - 1; i++) {
        const segment = segments[i]
        const index = url.indexOf(segment, position)
        if (index === -1 || index + segment.length > end) {
            return false
        }
        position = index + segment.length
    }
    return true
}

export function isUrlInHeatmapAllowlist(url: string, allowlist: string[]): boolean {
    return allowlist.some((pattern) => urlMatchesHeatmapAllowlistPattern(url, pattern))
}
