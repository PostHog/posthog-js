import { stripUrlHash } from '@posthog/core'
import { maskQueryParams } from '@posthog/browser-common/utils/request-utils'
import { MASKED, PERSONAL_DATA_URL_PARAMS } from '@posthog/browser-common/utils/event-utils'
import type { PostHogConfig } from 'posthog-js'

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

export function getNextBasePath(): string | undefined {
    try {
        return process.env.__NEXT_ROUTER_BASEPATH
    } catch {
        return undefined
    }
}

export function hasNextTrailingSlash(): boolean {
    try {
        return String(process.env.__NEXT_TRAILING_SLASH) === 'true'
    } catch {
        return false
    }
}

export function stripUrlSearch(path: string): string {
    const searchIndex = path.indexOf('?')
    if (searchIndex === -1) {
        return path
    }
    const hashIndex = path.indexOf('#')
    if (hashIndex !== -1 && hashIndex < searchIndex) {
        return path
    }
    return `${path.slice(0, searchIndex)}${hashIndex === -1 ? '' : path.slice(hashIndex)}`
}

export function resolveRawSearch(serializedSearch: string): string {
    if (!serializedSearch || typeof window === 'undefined' || !window.location.search) {
        return serializedSearch
    }
    try {
        if (new URLSearchParams(window.location.search).toString() === serializedSearch) {
            return window.location.search.slice(1)
        }
    } catch {
        // Fall back to the router-provided serialized query string
    }
    return serializedSearch
}

function decodeQueryKey(key: string): string {
    try {
        return decodeURIComponent(key.replace(/\+/g, ' '))
    } catch {
        return key
    }
}

function collectMatchedRawKeys(url: string, configuredParams: string[]): string[] {
    const queryIndex = url.indexOf('?')
    if (queryIndex === -1) {
        return []
    }
    const hashIndex = url.indexOf('#')
    if (hashIndex !== -1 && hashIndex < queryIndex) {
        return []
    }
    const queryString = hashIndex === -1 ? url.slice(queryIndex + 1) : url.slice(queryIndex + 1, hashIndex)
    if (!queryString) {
        return []
    }

    const targets = new Set(configuredParams)
    const matched = new Set<string>()
    for (const part of queryString.split('&')) {
        for (const piece of part.split('?')) {
            const eqIndex = piece.indexOf('=')
            const rawKey = eqIndex === -1 ? piece : piece.slice(0, eqIndex)
            if (rawKey && (targets.has(rawKey) || targets.has(decodeQueryKey(rawKey)))) {
                matched.add(rawKey)
            }
        }
    }

    return Array.from(matched)
}

export function sanitizePageViewUrl(url: string, config?: Partial<PostHogConfig>): string {
    const urlWithoutHash = config?.disable_capture_url_hashes === true ? stripUrlHash(url) : url
    if (!config?.mask_personal_data_properties) {
        return urlWithoutHash
    }
    const configuredParams = [...PERSONAL_DATA_URL_PARAMS, ...(config.custom_personal_data_properties ?? [])]
    const matchedRawKeys = collectMatchedRawKeys(urlWithoutHash, configuredParams)
    if (matchedRawKeys.length === 0) {
        return urlWithoutHash
    }
    return maskQueryParams(urlWithoutHash, matchedRawKeys, MASKED)
}

export function getCurrentUrl(path: string, basePath?: string, trailingSlash?: boolean): string | undefined {
    if (typeof window === 'undefined') {
        return undefined
    }

    return `${window.location.origin}${withBasePath(path, basePath, trailingSlash)}`
}

interface PageleaveConfigurableClient {
    __loaded?: boolean
    config?: Partial<PostHogConfig>
    set_config?: (config: Partial<PostHogConfig>) => void
}

const activePageleaveMounts = new WeakMap<object, number>()

/**
 * Enables `$pageleave` capture while at least one `PostHogPageView` is mounted
 * when `posthog-js` is still on its default `'if_capture_pageview'` mode.
 * Respects explicit `capture_pageleave: false` or `capture_pageleave: true`.
 */
export function acquirePageleaveCapture(posthog?: PageleaveConfigurableClient | null): (() => void) | undefined {
    if (!posthog || posthog.__loaded === false || typeof posthog.set_config !== 'function') {
        return undefined
    }

    const activeCount = activePageleaveMounts.get(posthog) ?? 0
    if (activeCount === 0) {
        if (posthog.config?.capture_pageleave !== 'if_capture_pageview') {
            return undefined
        }
        posthog.set_config({ capture_pageleave: true })
        activePageleaveMounts.set(posthog, 1)
    } else {
        activePageleaveMounts.set(posthog, activeCount + 1)
    }

    let released = false
    return () => {
        if (released) {
            return
        }
        released = true
        const remaining = (activePageleaveMounts.get(posthog) ?? 1) - 1
        if (remaining > 0) {
            activePageleaveMounts.set(posthog, remaining)
            return
        }
        activePageleaveMounts.delete(posthog)
        if (posthog.config?.capture_pageleave === true) {
            posthog.set_config?.({ capture_pageleave: 'if_capture_pageview' })
        }
    }
}
