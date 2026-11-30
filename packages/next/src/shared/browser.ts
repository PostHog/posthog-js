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

function withBasePath(path: string, basePath?: string, trailingSlash?: boolean): string {
    const normalizedBase = normalizeBasePath(basePath)
    if (!normalizedBase) {
        return path
    }
    if (path === '/') {
        return trailingSlash ? `${normalizedBase}/` : normalizedBase
    }
    if (path.startsWith('/?') || path.startsWith('/#')) {
        return trailingSlash ? `${normalizedBase}${path}` : `${normalizedBase}${path.slice(1)}`
    }
    return `${normalizedBase}${path.startsWith('/') ? path : `/${path}`}`
}

export function getCurrentUrl(path: string, basePath?: string, trailingSlash?: boolean): string | undefined {
    if (typeof window === 'undefined') {
        return undefined
    }

    return `${window.location.origin}${withBasePath(path, basePath, trailingSlash)}`
}
