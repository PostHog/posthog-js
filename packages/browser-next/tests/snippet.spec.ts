import { createPostHog } from '../src/composition/npm/index'
import { parseSnippetOptions, startSnippet } from '../src/composition/script/runtime'
import type { IPostHog } from '../src/core/types'

vi.mock('../src/composition/npm/index', () => ({ createPostHog: vi.fn() }))
const create = vi.mocked(createPostHog)
const url = 'https://cdn.example/nested/script.js?projectToken=phc_fixture'
const target = () => new EventTarget() as unknown as Window & { posthog?: unknown }
const client = () => ({ dispose: vi.fn(async () => {}) }) as unknown as IPostHog

afterEach(() => {
    vi.restoreAllMocks()
})

describe('snippet query configuration', () => {
    it('keeps SDK defaults and ignores unknown parameters', () => {
        expect(parseSnippetOptions(url + '&unknown=true')).toEqual({ projectToken: 'phc_fixture' })
    })

    it('accepts an explicit proxy base and the documented primitive options', () => {
        expect(
            parseSnippetOptions(
                url +
                    '&apiHost=https%3A%2F%2Fproxy.example%2Fph&uiHost=https%3A%2F%2Fus.posthog.com&capturePageview=false&optOutByDefault=true&debug=true&disableBotDetection=false&storage=false&flags=false&logs=false&surveys=false&autocapture=false&webVitals=false&errorTracking=false&toolbar=false&conversations=false&sessionRecording=false'
            )
        ).toEqual({
            projectToken: 'phc_fixture',
            apiHost: 'https://proxy.example/ph',
            uiHost: 'https://us.posthog.com',
            capturePageview: false,
            optOutByDefault: true,
            debug: true,
            disableBotDetection: false,
            storage: false,
            flags: false,
            logs: false,
            surveys: false,
            autocapture: false,
            webVitals: false,
            errorTracking: false,
            toolbar: false,
            conversations: false,
            sessionRecording: false,
        })
    })

    it.each([
        ['EU Cloud app host with proxy', 'https://proxy.example/ph', 'https://eu.posthog.com'],
        ['US Cloud app host with proxy', 'https://proxy.example', 'https://us.posthog.com'],
        ['US Cloud app host with trailing slash', 'https://proxy.example/ph', 'https://us.posthog.com/'],
        ['self-hosted UI host with base path', 'https://proxy.example/ph', 'https://selfhosted.example/posthog'],
        ['self-hosted HTTP UI host', 'http://localhost:8010/ingest', 'http://localhost:8000'],
    ])('accepts valid uiHost (%s)', (_label, apiHost, uiHost) => {
        const params = new URLSearchParams({ projectToken: 'phc_fixture', apiHost, uiHost })
        expect(parseSnippetOptions(`https://cdn.example/nested/script.js?${params}`)).toEqual({
            projectToken: 'phc_fixture',
            apiHost,
            uiHost,
        })
    })

    it('trims leading and trailing whitespace on apiHost and uiHost', () => {
        const params = new URLSearchParams({
            projectToken: 'phc_fixture',
            apiHost: '  https://proxy.example/ph\t',
            uiHost: '\n https://us.posthog.com/posthog  ',
        })
        expect(parseSnippetOptions(`https://cdn.example/nested/script.js?${params}`)).toEqual({
            projectToken: 'phc_fixture',
            apiHost: 'https://proxy.example/ph',
            uiHost: 'https://us.posthog.com/posthog',
        })
    })

    it.each([
        'https://cdn.example/script.js',
        'https://cdn.example/script.js?projectToken=%20',
        url + '&apiHost=%20',
        url + '&apiHost=javascript:bad',
        url + '&apiHost=https:proxy.example',
        url + '&apiHost=https:///path',
        url + '&apiHost=https://@proxy.example',
        url + '&apiHost=https://user:password@proxy.example',
        url + '&apiHost=https://proxy.example?',
        url + '&apiHost=https://proxy.example?token=bad',
        url + '&apiHost=https://proxy.example%23',
        url + '&apiHost=https://proxy.example%23fragment',
        url + '&apiHost=https://proxy.example/my%20path',
        url + '&apiHost=https://proxy.example%09/ph',
        url + '&apiHost=https://proxy.example\\ph',
        url + '&uiHost=',
        url + '&uiHost=%20',
        url + '&uiHost=javascript:bad',
        url + '&uiHost=https:us.posthog.com',
        url + '&uiHost=https:///path',
        url + '&uiHost=https://@us.posthog.com',
        url + '&uiHost=https://user:password@us.posthog.com',
        url + '&uiHost=https://us.posthog.com?',
        url + '&uiHost=https://us.posthog.com?token=bad',
        url + '&uiHost=https://us.posthog.com%23',
        url + '&uiHost=https://us.posthog.com/%23',
        url + '&uiHost=https://us.posthog.com%23fragment',
        url + '&uiHost=https://us.posthog.com/my%20path',
        url + '&uiHost=https://us.posthog.com%0a/app',
        url + '&uiHost=https://us.posthog.com\\app',
        url + '&capturePageview=1',
        url + '&storage=true',
        url + '&flags=true',
    ])('rejects invalid configuration', (input) => {
        expect(() => parseSnippetOptions(input)).toThrow()
    })
})

describe('snippet data-* attribute and data-config configuration', () => {
    const bareUrl = 'https://cdn.example/nested/script.js'

    it('accepts primary data-* attributes without query parameters and ignores unknown attributes', () => {
        expect(
            parseSnippetOptions(bareUrl, {
                projectToken: '  phc_attr  ',
                apiHost: 'https://proxy.example/ph',
                uiHost: 'https://us.posthog.com',
                capturePageview: 'false',
                optOutByDefault: 'true',
                debug: 'true',
                disableBotDetection: 'false',
                storage: 'false',
                flags: 'false',
                logs: 'false',
                surveys: 'false',
                autocapture: 'false',
                webVitals: 'false',
                errorTracking: 'false',
                toolbar: 'false',
                conversations: 'false',
                sessionRecording: 'false',
                cfasync: 'false',
                testid: 'posthog-script',
            })
        ).toEqual({
            projectToken: 'phc_attr',
            apiHost: 'https://proxy.example/ph',
            uiHost: 'https://us.posthog.com',
            capturePageview: false,
            optOutByDefault: true,
            debug: true,
            disableBotDetection: false,
            storage: false,
            flags: false,
            logs: false,
            surveys: false,
            autocapture: false,
            webVitals: false,
            errorTracking: false,
            toolbar: false,
            conversations: false,
            sessionRecording: false,
        })
    })

    it('accepts structured JSON options via data-config including projectToken', () => {
        expect(
            parseSnippetOptions(bareUrl, {
                config: JSON.stringify({
                    projectToken: ' phc_json ',
                    apiHost: 'https://proxy.example/ph',
                    uiHost: 'https://eu.posthog.com',
                    capturePageview: false,
                    analytics: { personProfiles: 'always', flushAt: 10 },
                    bootstrap: { distinctId: 'user-1', isIdentifiedId: true },
                    flags: { evaluationContexts: ['web'] },
                }),
            })
        ).toEqual({
            projectToken: 'phc_json',
            apiHost: 'https://proxy.example/ph',
            uiHost: 'https://eu.posthog.com',
            capturePageview: false,
            analytics: { personProfiles: 'always', flushAt: 10 },
            bootstrap: { distinctId: 'user-1', isIdentifiedId: true },
            flags: { evaluationContexts: ['web'] },
        })
    })

    it('applies precedence: explicit data-* attribute > data-config JSON > query parameter', () => {
        expect(
            parseSnippetOptions(
                'https://cdn.example/nested/script.js?projectToken=phc_query&apiHost=https%3A%2F%2Fquery.example&uiHost=https%3A%2F%2Fus.posthog.com&capturePageview=true&debug=true&flags=false',
                {
                    config: JSON.stringify({
                        projectToken: 'phc_json',
                        apiHost: 'https://json.example',
                        uiHost: 'https://eu.posthog.com',
                        capturePageview: false,
                        flags: { evaluationContexts: ['web'] },
                        bootstrap: { distinctId: 'bootstrapped' },
                    }),
                    projectToken: 'phc_attr',
                    apiHost: 'https://attr.example',
                }
            )
        ).toEqual({
            projectToken: 'phc_attr',
            apiHost: 'https://attr.example',
            uiHost: 'https://eu.posthog.com',
            capturePageview: false,
            debug: true,
            flags: { evaluationContexts: ['web'] },
            bootstrap: { distinctId: 'bootstrapped' },
        })
    })

    it('allows explicit data-* disable attributes to override data-config objects', () => {
        expect(
            parseSnippetOptions(bareUrl, {
                projectToken: 'phc_attr',
                config: JSON.stringify({ flags: { evaluationContexts: ['web'] } }),
                flags: 'false',
            })
        ).toEqual({
            projectToken: 'phc_attr',
            flags: false,
        })
    })

    it.each([
        ['empty projectToken attribute', bareUrl, { projectToken: '   ' }],
        ['invalid apiHost attribute', bareUrl, { projectToken: 'phc_attr', apiHost: 'javascript:bad' }],
        ['invalid uiHost attribute', bareUrl, { projectToken: 'phc_attr', uiHost: 'https://us.posthog.com?' }],
        ['invalid boolean attribute', bareUrl, { projectToken: 'phc_attr', debug: '1' }],
        ['invalid disable attribute', bareUrl, { projectToken: 'phc_attr', flags: 'true' }],
        ['empty data-config', bareUrl, { projectToken: 'phc_attr', config: '' }],
        ['malformed data-config JSON', bareUrl, { projectToken: 'phc_attr', config: '{' }],
        ['null data-config', bareUrl, { projectToken: 'phc_attr', config: 'null' }],
        ['array data-config', bareUrl, { projectToken: 'phc_attr', config: '[]' }],
        ['primitive data-config', bareUrl, { projectToken: 'phc_attr', config: '"string"' }],
        ['blank projectToken in data-config', bareUrl, { config: '{"projectToken":"   "}' }],
        ['non-string projectToken in data-config', bareUrl, { config: '{"projectToken":123}' }],
        [
            'invalid query param even when data attribute is valid',
            url + '&uiHost=javascript:bad',
            { projectToken: 'phc_attr', uiHost: 'https://us.posthog.com' },
        ],
    ])('rejects %s', (_label, inputUrl, attributes) => {
        expect(() => parseSnippetOptions(inputUrl, attributes)).toThrow()
    })
})

describe('snippet installation', () => {
    it('creates the client from the parsed script options', async () => {
        create.mockResolvedValueOnce(client())
        await startSnippet(url + '&uiHost=https%3A%2F%2Feu.posthog.com&flags=false', target())
        expect(create).toHaveBeenCalledWith({
            projectToken: 'phc_fixture',
            uiHost: 'https://eu.posthog.com',
            flags: false,
        })
    })

    it('contains invalid uiHost without leaking query values', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const window = target()
        await expect(startSnippet(url + '&uiHost=javascript:bad', window)).resolves.toBeUndefined()
        expect(create).not.toHaveBeenCalled()
        expect(window.posthog).toBeUndefined()
        expect(error).toHaveBeenCalledWith('PostHog script', 'initialization failed')
    })

    it('creates the client from data-* attributes and data-config JSON', async () => {
        create.mockResolvedValueOnce(client())
        await startSnippet('https://cdn.example/nested/script.js', target(), {
            projectToken: 'phc_attr',
            uiHost: 'https://eu.posthog.com',
            config: JSON.stringify({ capturePageview: false, bootstrap: { distinctId: 'u1' } }),
        })
        expect(create).toHaveBeenCalledWith({
            projectToken: 'phc_attr',
            uiHost: 'https://eu.posthog.com',
            capturePageview: false,
            bootstrap: { distinctId: 'u1' },
        })
    })

    it('contains invalid data-config without leaking config contents', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const window = target()
        await expect(
            startSnippet('https://cdn.example/nested/script.js', window, {
                projectToken: 'phc_secret_attr',
                config: '{invalid',
            })
        ).resolves.toBeUndefined()
        expect(create).not.toHaveBeenCalled()
        expect(window.posthog).toBeUndefined()
        expect(error).toHaveBeenCalledWith('PostHog script', 'initialization failed')
    })

    it('publishes only after factory readiness, with one winner across concurrent tags', async () => {
        let resolve!: (value: IPostHog) => void
        create.mockImplementationOnce(
            () =>
                new Promise((done) => {
                    resolve = done
                })
        )
        const window = target()
        const ready = vi.fn((event: Event) => {
            expect((event as CustomEvent).detail).toBe(window.posthog)
        })
        // oxlint-disable-next-line posthog-js/no-add-event-listener
        window.addEventListener('posthog:ready', ready)
        const pending = startSnippet(url, window)
        await startSnippet(url + '_second', window)
        expect(create).toHaveBeenCalledOnce()
        expect(window.posthog).toBeUndefined()
        expect(ready).not.toHaveBeenCalled()
        const value = client()
        resolve(value)
        await pending
        expect(window.posthog).toBe(value)
        expect(ready).toHaveBeenCalledOnce()
        await startSnippet(url, window)
        expect(create).toHaveBeenCalledOnce()
    })

    it('does not touch an occupied global, including a reserved undefined property', async () => {
        const window = target()
        window.posthog = undefined
        await startSnippet(url, window)
        expect(create).not.toHaveBeenCalled()
    })

    it('disposes its unpublished client if another installer wins during initialization', async () => {
        const window = target()
        const legacy = {}
        const value = client()
        create.mockImplementationOnce(async () => {
            window.posthog = legacy
            return value
        })
        const ready = vi.fn()
        // oxlint-disable-next-line posthog-js/no-add-event-listener
        window.addEventListener('posthog:ready', ready)
        await startSnippet(url, window)
        expect(window.posthog).toBe(legacy)
        expect(value.dispose).toHaveBeenCalledOnce()
        expect(ready).not.toHaveBeenCalled()
    })

    it('contains diagnostic failures when initialization cannot complete', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {
            throw new Error('console unavailable')
        })
        await expect(startSnippet('https://cdn.example/script.js', target())).resolves.toBeUndefined()
    })

    it('contains initialization failure, redacts errors, and permits a subsequent tag to retry', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        create.mockRejectedValueOnce(new Error('secret token in original error'))
        const window = target()
        await expect(startSnippet(url, window)).resolves.toBeUndefined()
        expect(error).toHaveBeenCalledWith('PostHog script', 'initialization failed')
        const value = client()
        create.mockResolvedValueOnce(value)
        await startSnippet(url, window)
        expect(window.posthog).toBe(value)
    })
})
