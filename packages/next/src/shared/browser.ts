function normalizeBasePath(basePath?: string): string {
    if (!basePath) {
        return ''
    }
    const trimmed = basePath.trim().replace(/\/+$/, '')
    if (!trimmed || trimmed === '/') {
        return ''
    }
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function withBasePath(path: string, basePath?: string): string {
    const normalizedBase = normalizeBasePath(basePath)
    if (!normalizedBase) {
        return path
    }
    if (path === '/') {
        return normalizedBase
    }
    if (path.startsWith('/?') || path.startsWith('/#')) {
        return `${normalizedBase}${path.slice(1)}`
    }
    return `${normalizedBase}${path.startsWith('/') ? path : `/${path}`}`
}

export function getCurrentUrl(path: string, basePath?: string): string | undefined {
    if (typeof window === 'undefined') {
        return undefined
    }

    return `${window.location.origin}${withBasePath(path, basePath)}`
}
