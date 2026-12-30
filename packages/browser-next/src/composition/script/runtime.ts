import { createPostHog } from '../npm/index'
import { createLogger } from '../../platform/logger'
import type { PostHogOptions } from '../../core/types'

const installation = Symbol.for('posthog.browser.snippet')

type SnippetWindow = Window & { posthog?: unknown; [installation]?: boolean }
export type SnippetAttributes = Readonly<Record<string, string | undefined>>

const hostOptions = ['apiHost', 'uiHost'] as const
const booleanOptions = ['capturePageview', 'optOutByDefault', 'debug', 'disableBotDetection'] as const
const disableOptions = [
    'storage',
    'flags',
    'logs',
    'surveys',
    'autocapture',
    'webVitals',
    'errorTracking',
    'toolbar',
    'conversations',
    'sessionRecording',
] as const

function validateHost(key: string, raw: string): string {
    const value = raw.trim()
    if (!/^https?:\/\/[^/]/i.test(value) || /[\s?#\\]/.test(value) || /^https?:\/\/[^/]*@/i.test(value)) {
        throw new Error(`Invalid ${key}`)
    }
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new Error(`Invalid ${key}`)
    }
    return value
}

function getAttribute(attributes: SnippetAttributes | undefined, key: string): string | null {
    if (!attributes || !Object.prototype.hasOwnProperty.call(attributes, key)) return null
    const value = attributes[key]
    return typeof value === 'string' ? value : null
}

function applyPrimitiveOptions(options: Partial<PostHogOptions>, get: (key: string) => string | null): void {
    const rawToken = get('projectToken')
    if (rawToken !== null) {
        const projectToken = rawToken.trim()
        if (!projectToken) throw new Error('Invalid projectToken')
        options.projectToken = projectToken
    }
    for (const key of hostOptions) {
        const raw = get(key)
        if (raw !== null) options[key] = validateHost(key, raw)
    }
    for (const key of booleanOptions) {
        const value = get(key)
        if (value === null) continue
        if (value !== 'true' && value !== 'false') throw new Error('Invalid boolean option')
        options[key] = value === 'true'
    }
    for (const key of disableOptions) {
        const value = get(key)
        if (value === null) continue
        if (value !== 'false') throw new Error('Invalid disable option')
        options[key] = false
    }
}

/**
 * Parses classic-script options from `data-*` attributes (primary), `data-config` JSON, and allowlisted query params.
 * Precedence: explicit `data-*` attribute > `data-config` JSON > query param. Omitted options retain factory defaults.
 */
export function parseSnippetOptions(scriptUrl: string, attributes?: SnippetAttributes): PostHogOptions {
    const query = new URL(scriptUrl).searchParams
    let options: Partial<PostHogOptions> = {}
    applyPrimitiveOptions(options, (key) => query.get(key))
    if (attributes) {
        const rawConfig = getAttribute(attributes, 'config')
        if (rawConfig !== null) {
            const parsed: unknown = JSON.parse(rawConfig)
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                throw new Error('Invalid config')
            }
            options = { ...options, ...(parsed as Partial<PostHogOptions>) }
        }
        applyPrimitiveOptions(options, (key) => getAttribute(attributes, key))
    }
    const projectToken = typeof options.projectToken === 'string' ? options.projectToken.trim() : ''
    if (!projectToken) throw new Error('Missing projectToken')
    options.projectToken = projectToken
    return options as PostHogOptions
}

export async function startSnippet(
    scriptUrl: string,
    target: SnippetWindow,
    attributes?: SnippetAttributes
): Promise<void> {
    if ('posthog' in target || target[installation]) return
    let reserved = false
    try {
        const options = parseSnippetOptions(scriptUrl, attributes)
        target[installation] = reserved = true
        const client = await createPostHog(options)
        // Another installer may claim the global while optional modules initialize.
        if ('posthog' in target) {
            await client.dispose()
            return
        }
        target.posthog = client
        target.dispatchEvent(new CustomEvent('posthog:ready', { detail: client }))
    } catch {
        // Never expose the script URL, token, or customer-controlled error text.
        createLogger('PostHog script', { enabled: true }).error('initialization failed')
    } finally {
        if (reserved) delete target[installation]
    }
}
