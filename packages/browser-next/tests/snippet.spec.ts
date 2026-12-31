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
