import { isUndefined } from '@posthog/core'
import { DEFAULT_API_HOST } from '../src/shared/constants'
import {
    NEXTJS_CLIENT_DEFAULTS,
    getProjectTokenOption,
    isSecretClientProjectToken,
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveClientOptions,
    resolveHostOrDefault,
    resolveProjectToken,
    resolveUiHost,
    sanitizePublicRegisteredHost,
    withDefaultTracingHeaders,
} from '../src/shared/config'

describe('shared config', () => {
    const originalEnv = process.env

    beforeEach(() => {
        vi.clearAllMocks()
        process.env = { ...originalEnv }
        delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN
        delete process.env.NEXT_PUBLIC_POSTHOG_KEY
        delete process.env.NEXT_PUBLIC_POSTHOG_HOST
    })

    afterAll(() => {
        process.env = originalEnv
    })

    it('normalizes strings and returns undefined for non-strings', () => {
        expect(normalizeConfigValue('  phc_test123\n')).toBe('phc_test123')
        expect(normalizeConfigValue('   ')).toBeUndefined()
        expect(normalizeConfigValue(undefined)).toBeUndefined()
        expect(normalizeConfigValue(null)).toBeUndefined()
        expect(normalizeConfigValue(123)).toBeUndefined()
        expect(normalizeConfigValue({ value: 'phc_test123' })).toBeUndefined()
    })

    it('warns and returns undefined when projectToken is not a string and no env fallback exists', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        expect(resolveProjectToken({ value: 'phc_test123' })).toBeUndefined()

        expect(warnSpy).toHaveBeenCalledWith(
            '[PostHog Next.js] projectToken is required — set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN or pass projectToken. PostHog will not be initialized'
        )
        warnSpy.mockRestore()
    })

    it('falls back to env projectToken when explicit projectToken is not a string', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = '  phc_from_env\n'

        expect(resolveProjectToken({ value: 'phc_test123' })).toBe('phc_from_env')
    })

    it.each([
        ['NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN only', { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_token' }, 'phc_token'],
        ['legacy NEXT_PUBLIC_POSTHOG_KEY only', { NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy' }, 'phc_legacy'],
        [
            'NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN over NEXT_PUBLIC_POSTHOG_KEY',
            { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_token', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy' },
            'phc_token',
        ],
        [
            'legacy NEXT_PUBLIC_POSTHOG_KEY when NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is blank',
            { NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: '  ', NEXT_PUBLIC_POSTHOG_KEY: 'phc_legacy' },
            'phc_legacy',
        ],
    ])('resolves the project token from %s', (_case, env, expected) => {
        Object.assign(process.env, env)

        expect(resolveProjectToken(undefined)).toBe(expected)
    })

    it('prefers an explicit project token over env vars', () => {
        process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = 'phc_token'
        process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_legacy'

        expect(resolveProjectToken('phc_explicit')).toBe('phc_explicit')
    })

    it.each([
        ['projectToken', { projectToken: 'phc_token' }, 'phc_token'],
        ['deprecated apiKey', { apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['projectToken over apiKey', { projectToken: 'phc_token', apiKey: 'phc_legacy' }, 'phc_token'],
        ['apiKey when projectToken is blank', { projectToken: '', apiKey: 'phc_legacy' }, 'phc_legacy'],
        ['neither', {}, undefined],
    ])('reads the project token option from %s', (_case, options, expected) => {
        expect(getProjectTokenOption(options)).toBe(expected)
    })

    it('uses the default host when explicit and env hosts are not strings', () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = ''

        expect(resolveHostOrDefault({ value: 'https://custom.posthog.com' })).toBe(DEFAULT_API_HOST)
    })

    it.each([
        ['valid https host', 'https://eu.i.posthog.com', 'https://eu.i.posthog.com'],
        ['valid http host with path @', 'http://localhost:8000/ingest/@org', 'http://localhost:8000/ingest/@org'],
        ['trimmed valid host', '  https://analytics.example.com/  ', 'https://analytics.example.com/'],
        ['username and password', 'https://user:secret@analytics.example.com', undefined],
        ['username only', 'https://token@analytics.example.com', undefined],
        ['password only', 'https://:secret@analytics.example.com', undefined],
        ['protocol-relative with credentials', '//user:secret@analytics.example.com', undefined],
        ['relative path', '/ingest', undefined],
        ['non-http scheme', 'ftp://analytics.example.com', undefined],
        ['invalid URL', 'not-a-url', undefined],
        ['empty string', '   ', undefined],
        ['undefined', undefined, undefined],
    ])('sanitizes registered host for browser forwarding (%s)', (_label, input, expected) => {
        expect(sanitizePublicRegisteredHost(input)).toBe(expected)
    })

    it('disables automatic capture_pageview in NEXTJS_CLIENT_DEFAULTS so PostHogPageView owns pageviews', () => {
        expect(NEXTJS_CLIENT_DEFAULTS.capture_pageview).toBe(false)
        expect(NEXTJS_CLIENT_DEFAULTS.disable_capture_url_hashes).toBe(true)
    })

    it.each([
        ['EU ingest host', '/ingest', undefined, 'https://eu.i.posthog.com', 'https://eu.posthog.com'],
        ['US ingest host', '/ingest', undefined, 'https://us.i.posthog.com', 'https://us.posthog.com'],
        [
            'self-hosted host',
            '/ingest',
            undefined,
            'https://analytics.example.com/sub',
            'https://analytics.example.com',
        ],
        [
            'explicit ui_host override',
            '/ingest',
            'https://custom-ui.example.com',
            'https://eu.i.posthog.com',
            'https://custom-ui.example.com',
        ],
        ['non-relative api_host', 'https://eu.i.posthog.com', undefined, 'https://eu.i.posthog.com', undefined],
        ['protocol-relative api_host', '//proxy.example.com', undefined, 'https://eu.i.posthog.com', undefined],
        ['explicit null ui_host', '/ingest', null, 'https://eu.i.posthog.com', undefined],
        ['relative env host', '/ingest', undefined, '/ingest', undefined],
        ['non-http env host', '/ingest', undefined, 'ftp://example.com', undefined],
        ['invalid env host URL', '/ingest', undefined, 'not-a-url', undefined],
        ['prototype property hostname', '/ingest', undefined, 'https://constructor', 'https://constructor'],
    ])('resolves ui_host for %s', (_label, apiHost, explicitUiHost, envHost, expected) => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = envHost

        expect(resolveUiHost(apiHost, explicitUiHost)).toBe(expected)
    })

    it.each([
        [
            'absolute NEXT_PUBLIC_POSTHOG_HOST over upstreamHost',
            'https://us.i.posthog.com',
            'http://posthog.internal:8000',
            'https://us.posthog.com',
        ],
        [
            'upstreamHost when NEXT_PUBLIC_POSTHOG_HOST is relative',
            '/ingest',
            'https://eu.i.posthog.com',
            'https://eu.posthog.com',
        ],
        [
            'upstreamHost when NEXT_PUBLIC_POSTHOG_HOST is unset',
            undefined,
            'https://eu.i.posthog.com',
            'https://eu.posthog.com',
        ],
        ['undefined when both env and upstreamHost are relative', '/ingest', '/proxy', undefined],
    ])('resolves ui_host with %s', (_label, envHost, upstreamHost, expected) => {
        if (isUndefined(envHost)) {
            delete process.env.NEXT_PUBLIC_POSTHOG_HOST
        } else {
            process.env.NEXT_PUBLIC_POSTHOG_HOST = envHost
        }

        expect(resolveUiHost('/ingest', undefined, upstreamHost)).toBe(expected)
    })

    it.each([
        ['phx_ personal API key', 'phx_', 'phx_super_secret_personal_key'],
        ['phs_ project secret API key', 'phs_', 'phs_super_secret_project_key'],
        ['pha_ OAuth access token', 'pha_', 'pha_super_secret_oauth_access'],
        ['phr_ OAuth refresh token', 'phr_', 'phr_super_secret_oauth_refresh'],
        ['phh_ secret key', 'phh_', 'phh_super_secret_hook_key'],
        ['phe_ secret key', 'phe_', 'phe_super_secret_internal_key'],
    ])('rejects %s without logging the raw secret', (_label, prefix, secret) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            expect(isSecretClientProjectToken(secret)).toBe(true)
            expect(isUsableClientProjectToken(secret)).toBe(false)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(String(warnSpy.mock.calls[0][0])).toContain(prefix)
            expect(String(warnSpy.mock.calls[0][0])).not.toContain(secret)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns without echoing non-phc_ tokens while keeping them usable', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const customToken = 'custom_secret_token_value'

        try {
            expect(isSecretClientProjectToken('phc_valid_project_token')).toBe(false)
            expect(isSecretClientProjectToken(customToken)).toBe(false)
            expect(isUsableClientProjectToken(customToken)).toBe(true)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy.mock.calls[0][0]).not.toContain(customToken)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('suppresses missing projectToken warning when shouldWarn is false', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            expect(resolveProjectToken(undefined, false)).toBeUndefined()
            expect(warnSpy).not.toHaveBeenCalled()
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('resolveClientOptions applies defaults, derives ui_host, preserves ui_host: null, and is idempotent', () => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com'

        const derived = resolveClientOptions({ api_host: '  /ingest  ', capture_exceptions: false })
        expect(derived).toEqual({
            ...NEXTJS_CLIENT_DEFAULTS,
            capture_exceptions: false,
            api_host: '/ingest',
            ui_host: 'https://eu.posthog.com',
        })
        expect(resolveClientOptions(derived)).toEqual(derived)

        const optedOutUiHost = resolveClientOptions({ api_host: '/ingest', ui_host: null })
        expect(optedOutUiHost).toEqual({
            ...NEXTJS_CLIENT_DEFAULTS,
            api_host: '/ingest',
            ui_host: null,
        })
        expect(resolveClientOptions(optedOutUiHost)).toEqual(optedOutUiHost)
    })

    it('adds current hostname to tracing_headers unless already configured', () => {
        expect(withDefaultTracingHeaders({ api_host: 'https://us.i.posthog.com' })).toEqual({
            api_host: 'https://us.i.posthog.com',
            tracing_headers: [window.location.hostname],
        })
        expect(withDefaultTracingHeaders({ tracing_headers: [] })).toEqual({ tracing_headers: [] })
    })
})
