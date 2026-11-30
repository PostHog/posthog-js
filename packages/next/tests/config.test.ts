import { DEFAULT_API_HOST } from '../src/shared/constants'
import {
    NEXTJS_CLIENT_DEFAULTS,
    getProjectTokenOption,
    isUsableClientProjectToken,
    normalizeConfigValue,
    resolveHostOrDefault,
    resolveProjectToken,
    resolveUiHost,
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

    it('enables capture_pageleave in NEXTJS_CLIENT_DEFAULTS alongside capture_pageview: false', () => {
        expect(NEXTJS_CLIENT_DEFAULTS.capture_pageview).toBe(false)
        expect(NEXTJS_CLIENT_DEFAULTS.capture_pageleave).toBe(true)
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
        ['relative env host', '/ingest', undefined, '/ingest', undefined],
    ])('resolves ui_host for %s', (_label, apiHost, explicitUiHost, envHost, expected) => {
        process.env.NEXT_PUBLIC_POSTHOG_HOST = envHost

        expect(resolveUiHost(apiHost, explicitUiHost)).toBe(expected)
    })

    it.each([
        ['phx_ personal API key', 'phx_super_secret_personal_key'],
        ['phs_ project secret API key', 'phs_super_secret_project_key'],
    ])('rejects %s without logging the raw secret', (_label, secret) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()

        try {
            expect(isUsableClientProjectToken(secret)).toBe(false)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy.mock.calls[0][0]).not.toContain(secret)
        } finally {
            warnSpy.mockRestore()
        }
    })

    it('warns without echoing non-phc_ tokens while keeping them usable', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation()
        const customToken = 'custom_secret_token_value'

        try {
            expect(isUsableClientProjectToken(customToken)).toBe(true)
            expect(warnSpy).toHaveBeenCalledTimes(1)
            expect(warnSpy.mock.calls[0][0]).not.toContain(customToken)
        } finally {
            warnSpy.mockRestore()
        }
    })
})
