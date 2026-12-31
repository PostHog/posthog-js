// @vitest-environment jsdom
import type { Survey } from '../src'
import { DisplaySurveyType, PostHogSurveys, SurveyType } from '../src/surveys'
import { SURVEYS, type SurveysConfig, type SurveysExtensionHost, type SurveysManager } from '../src/surveys-config'
import type { SurveyCallback } from '../src/types/surveys'
import type { RemoteConfig } from '../src/types/remote-config'
import { TestClient } from './helpers/test-client'

const definition = {
    id: 'survey',
    name: 'Survey',
    type: SurveyType.Popover,
    questions: [],
    start_date: '2026-01-01',
    end_date: null,
    conditions: null,
} as unknown as Survey

const flush = () => vi.advanceTimersByTimeAsync(0)

const create = async ({
    remote = false,
    cached,
    bundled = false,
    config = {},
}: {
    remote?: boolean
    cached?: Survey[]
    bundled?: boolean
    config?: Partial<SurveysConfig>
} = {}) => {
    const client = new TestClient({ requestResponse: { statusCode: 200, json: { surveys: [definition] } } })
    if (cached) {
        client.kv.set(SURVEYS, cached)
    }
    const settings = {
        disableSurveys: false,
        cookielessMode: false,
        advancedEnableSurveys: false,
        requestTimeoutMs: 10000,
        ...config,
    }
    const manager: SurveysManager = {
        getActiveMatchingSurveys: vi.fn((callback: SurveyCallback, forceReload) =>
            surveys.getSurveys((matching) => callback(matching), forceReload)
        ),
        checkSurveyEligibility: vi.fn(() => ({ eligible: true })),
        checkSurveyRenderability: vi.fn(() => ({ eligible: true })),
        renderSurvey: vi.fn(),
        handlePopoverSurvey: vi.fn(),
        cancelSurvey: vi.fn(),
    }
    const generateSurveys = vi.fn(() => manager)
    let finishLoading: ((error?: unknown) => void) | undefined
    const extensions: SurveysExtensionHost = {
        generateSurveys: bundled ? generateSurveys : undefined,
        loadExternalDependency: vi.fn((callback) => {
            finishLoading = (error) => {
                extensions.generateSurveys = error ? undefined : generateSurveys
                callback(error)
            }
        }),
    }
    const surveys = new PostHogSurveys({ get: () => settings, getExtensions: () => extensions })
    const publish = (enabled: boolean) =>
        surveys.onRemoteConfig({ ok: true, config: { surveys: enabled } as RemoteConfig })
    await surveys.setup(client)
    return {
        client,
        surveys,
        manager,
        generateSurveys,
        load: extensions.loadExternalDependency,
        publish,
        publishRemote: () => publish(remote),
        finishLoading: async (error?: unknown) => {
            finishLoading!(error)
            await flush()
        },
    }
}

describe('surveys renderer when remote config reports no active surveys', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
        document.body.innerHTML = ''
    })

    it('is not loaded while the application does not use the surveys API', async () => {
        const { surveys, client, load, publishRemote } = await create()
        publishRemote()
        surveys.loadIfEnabled()
        surveys.reset()
        surveys.cancelPendingSurvey('survey')
        surveys.handlePageUnload()
        await flush()

        expect(load).not.toHaveBeenCalled()
        expect(client.sentRequests).toEqual([])
    })

    it.each([
        ['surveys are enabled', { remote: true }, true],
        ['surveys are force-enabled', { config: { advancedEnableSurveys: true } }, true],
        ['definitions are cached from earlier API use', { cached: [definition] }, false],
    ])('is loaded without an API call when %s', async (_, options, enabled) => {
        const { load, generateSurveys, publishRemote, finishLoading } = await create(options)
        publishRemote()
        expect(load).toHaveBeenCalledOnce()
        await finishLoading()
        expect(generateSurveys).toHaveBeenCalledWith(enabled)
    })

    it('is not loaded without an API call when the cached definitions are empty', async () => {
        const { surveys, load, publishRemote, finishLoading } = await create({ cached: [] })
        publishRemote()
        expect(load).not.toHaveBeenCalled()
        expect(surveys.canRenderSurvey('survey').disabledReason).toBe('Survey not found')
        const callback = vi.fn()
        surveys.getActiveMatchingSurveys(callback)
        await finishLoading()
        expect(callback.mock.calls).toEqual([[[]]])
    })

    it('is initialized without an API call when it is bundled', async () => {
        const { generateSurveys, publishRemote } = await create({ bundled: true })
        publishRemote()
        expect(generateSurveys).toHaveBeenCalledWith(false)
    })

    it('is loaded with automatic display when surveys are enabled later', async () => {
        const { load, generateSurveys, publish, finishLoading } = await create()
        publish(false)
        expect(load).not.toHaveBeenCalled()
        publish(true)
        await finishLoading()
        expect(generateSurveys).toHaveBeenCalledWith(true)
    })

    const callbackMethods = [
        ['onSurveysLoaded', [[definition], { isLoaded: true }]],
        ['getSurveys', [[definition], { isLoaded: true }]],
        ['getActiveMatchingSurveys', [[definition]]],
        ['onActiveMatchingSurveysChanged', [[definition], { isLoaded: true }]],
    ] as const

    it.each(callbackMethods)('%s after remote config loads it and delivers once', async (method, result) => {
        const { surveys, client, load, generateSurveys, publishRemote, finishLoading } = await create()
        publishRemote()
        const callback = vi.fn()
        surveys[method](callback)
        await flush()

        expect(load).toHaveBeenCalledOnce()
        expect(callback).not.toHaveBeenCalled()

        await finishLoading()
        expect(generateSurveys).toHaveBeenCalledWith(false)
        expect(callback.mock.calls).toEqual([result])
        expect(client.sentRequests).toHaveLength(1)
    })

    it.each(['onSurveysLoaded', 'onActiveMatchingSurveysChanged'] as const)(
        '%s before remote config loads it as soon as the config arrives',
        async (method) => {
            const { surveys, load, publishRemote, finishLoading } = await create()
            const callback = vi.fn()
            surveys[method](callback)
            expect(load).not.toHaveBeenCalled()
            publishRemote()
            expect(load).toHaveBeenCalledOnce()
            await finishLoading()
            expect(callback).toHaveBeenCalledOnce()
        }
    )

    it('can render and check the surveys that a callback receives', async () => {
        const { surveys, manager, publishRemote, finishLoading } = await create()
        publishRemote()
        const reasons: unknown[] = []
        surveys.getSurveys(([survey]) => {
            reasons.push(surveys.canRenderSurvey(survey.id))
            surveys.displaySurvey(survey.id, { displayType: DisplaySurveyType.Popover } as any)
        })
        await flush()
        await finishLoading()
        expect(reasons).toEqual([{ visible: true, disabledReason: undefined }])
        expect(manager.handlePopoverSurvey).toHaveBeenCalledOnce()
    })

    it('canRenderSurvey keeps its synchronous results', async () => {
        const { surveys, client, publishRemote, finishLoading } = await create()
        publishRemote()
        expect(surveys.canRenderSurvey('survey')).toEqual({ visible: false, disabledReason: 'Survey not found' })
        await flush()
        expect(surveys.canRenderSurvey('survey')).toEqual({
            visible: false,
            disabledReason: expect.stringContaining('not yet loaded'),
        })
        client.canCapture = false
        expect(surveys.canRenderSurvey('survey').disabledReason).toMatch(/captur/i)
        client.canCapture = true
        await finishLoading()
        expect(surveys.canRenderSurvey('survey')).toEqual({ visible: true, disabledReason: undefined })
    })

    it.each([
        ['survey', { visible: true, disabledReason: undefined }],
        ['missing', { visible: false, disabledReason: 'Survey not found' }],
    ])('canRenderSurveyAsync resolves for %s', async (id, expected) => {
        const { surveys, publishRemote, finishLoading } = await create()
        publishRemote()
        const reason = surveys.canRenderSurveyAsync(id, false)
        await flush()
        await finishLoading()
        await expect(reason).resolves.toEqual(expected)
    })

    it('displays only surveys that already have definitions', async () => {
        document.body.innerHTML = '<div id="target"></div>'
        const { surveys, manager, publishRemote, finishLoading } = await create()
        publishRemote()
        const popover = { displayType: DisplaySurveyType.Popover } as any
        surveys.displaySurvey('survey', { ...popover, properties: { call: 'before definitions' } })
        await flush()
        surveys.displaySurvey('survey', { ...popover, properties: { call: 'after definitions' } })
        surveys.renderSurvey(definition, '#target')
        expect(manager.handlePopoverSurvey).not.toHaveBeenCalled()

        await finishLoading()
        expect(manager.handlePopoverSurvey).toHaveBeenCalledOnce()
        expect(manager.handlePopoverSurvey).toHaveBeenCalledWith(
            definition,
            expect.objectContaining({ properties: { call: 'after definitions' } })
        )
        expect(manager.renderSurvey).toHaveBeenCalledOnce()
    })

    it('does not display a survey that was cancelled while it was loading', async () => {
        const { surveys, manager, publishRemote, finishLoading } = await create()
        publishRemote()
        surveys.getSurveys(() => {})
        await flush()
        surveys.displaySurvey('survey', { displayType: DisplaySurveyType.Popover } as any)
        surveys.cancelPendingSurvey('survey')
        await finishLoading()
        expect(manager.handlePopoverSurvey).not.toHaveBeenCalled()
    })

    it('does not display a survey that is cancelled when surveys have loaded', async () => {
        const { surveys, manager, publishRemote, finishLoading } = await create()
        publishRemote()
        surveys.getSurveys(() => {})
        await flush()
        surveys.displaySurvey('survey', { displayType: DisplaySurveyType.Popover } as any)
        surveys.onSurveysLoaded(() => surveys.cancelPendingSurvey('survey'))
        await finishLoading()
        expect(manager.handlePopoverSurvey).not.toHaveBeenCalled()
    })

    it('can cancel while the script stalls for longer than the request timeout', async () => {
        const { surveys, publishRemote } = await create()
        publishRemote()
        surveys.getSurveys(() => {})
        await vi.advanceTimersByTimeAsync(10000)
        surveys.cancelPendingSurvey('survey')
        const nextTask = vi.fn()
        setTimeout(nextTask, 0)
        await flush()
        expect(nextTask).toHaveBeenCalledOnce()
    })

    it('reports a failed load and still delivers definitions', async () => {
        const { surveys, load, publishRemote, finishLoading } = await create()
        publishRemote()
        const loaded = vi.fn()
        const fetched = vi.fn()
        const matching = vi.fn()
        surveys.onSurveysLoaded(loaded)
        surveys.getSurveys(fetched)
        surveys.getActiveMatchingSurveys(matching)
        const reason = surveys.canRenderSurveyAsync('survey', false)
        await flush()
        await finishLoading(new Error('dropped'))

        const notLoaded = expect.stringContaining('not yet loaded')
        expect(loaded.mock.calls).toEqual([[[], { isLoaded: false, error: 'Could not load surveys script' }]])
        expect(fetched.mock.calls).toEqual([[[definition], { isLoaded: true }]])
        expect(matching.mock.calls).toEqual([[[], { isLoaded: false, error: notLoaded }]])
        await expect(reason).resolves.toEqual({ visible: false, disabledReason: notLoaded })
        expect(load).toHaveBeenCalledOnce()
        expect(surveys.canRenderSurvey('survey')).toEqual({ visible: false, disabledReason: notLoaded })
    })

    it('loads again on the next call after a dropped connection', async () => {
        const { surveys, client, load, generateSurveys, publishRemote, finishLoading } = await create()
        publishRemote()
        const request = vi.spyOn(client, 'sendRequest').mockResolvedValue({ statusCode: 0 })
        const script = document.body.appendChild(document.createElement('script'))
        const loaded = vi.fn()
        surveys.onSurveysLoaded(loaded)
        await flush()
        await finishLoading({ target: script })
        expect(script.isConnected).toBe(false)
        expect(loaded).toHaveBeenCalledOnce()

        const matching = vi.fn()
        surveys.getActiveMatchingSurveys(matching)
        await flush()
        await finishLoading({ target: null })
        expect(load).toHaveBeenCalledTimes(2)
        expect(matching).toHaveBeenLastCalledWith([], expect.objectContaining({ isLoaded: false }))
        expect(loaded).toHaveBeenCalledOnce()

        request.mockResolvedValue({ statusCode: 200, json: { surveys: [definition] } })
        surveys.getActiveMatchingSurveys(matching)
        await flush()
        await finishLoading()
        expect(load).toHaveBeenCalledTimes(3)
        expect(generateSurveys).toHaveBeenCalledOnce()
        expect(matching).toHaveBeenLastCalledWith([definition])
        expect(loaded).toHaveBeenLastCalledWith([definition], { isLoaded: true })
    })

    it('delivers cached surveys only once a retried load can render them', async () => {
        const { surveys, publishRemote, finishLoading } = await create()
        publishRemote()
        surveys.getSurveys(() => {})
        await flush()
        await finishLoading(new Error('dropped'))

        const reasons: unknown[] = []
        surveys.getSurveys(([survey]) => reasons.push(surveys.canRenderSurvey(survey.id).visible))
        await flush()
        expect(reasons).toEqual([])
        await finishLoading()
        expect(reasons).toEqual([true])
    })

    it('reports a failed retry to a callback that was registered after the first failure', async () => {
        const { surveys, publishRemote, finishLoading } = await create()
        publishRemote()
        const first = vi.fn()
        const second = vi.fn()
        surveys.onSurveysLoaded(first)
        await finishLoading(new Error('dropped'))
        surveys.onSurveysLoaded(second)
        await finishLoading(new Error('dropped'))
        const failure = [[], { isLoaded: false, error: 'Could not load surveys script' }]
        expect(first.mock.calls).toEqual([failure])
        expect(second.mock.calls).toEqual([failure])
    })

    it('does not retry by itself while a matching subscription hears of failures', async () => {
        const { surveys, client, load, publishRemote, finishLoading } = await create()
        vi.spyOn(client, 'sendRequest').mockResolvedValue({ statusCode: 0 })
        publishRemote()
        const callback = vi.fn(() => {
            setTimeout(() => surveys.canRenderSurvey('survey'), 0)
        })
        surveys.onActiveMatchingSurveysChanged(callback)
        for (let round = 0; round < 5; round++) {
            await flush()
            await finishLoading(new Error('dropped'))
        }
        expect(callback).toHaveBeenCalledOnce()
        expect(load).toHaveBeenCalledTimes(2)
    })

    it('does not retry when definitions arrive for a matching subscription after a failed load', async () => {
        const { surveys, load, publishRemote, finishLoading } = await create()
        publishRemote()
        surveys.onActiveMatchingSurveysChanged(() => {})
        await flush()
        await finishLoading(new Error('blocked'))
        await flush()
        expect(load).toHaveBeenCalledOnce()
    })

    it('waits for the script when the request timeout is turned off', async () => {
        const { surveys, publishRemote, finishLoading } = await create({ config: { requestTimeoutMs: 0 } })
        publishRemote()
        const callback = vi.fn()
        surveys.getActiveMatchingSurveys(callback)
        await flush()
        await finishLoading()
        expect(callback.mock.calls).toEqual([[[definition]]])
    })

    it('does not call back when disposed while it is loading', async () => {
        const { surveys, publishRemote, finishLoading } = await create()
        publishRemote()
        const callback = vi.fn()
        surveys.getActiveMatchingSurveys(callback)
        surveys.getSurveys(callback)
        await flush()
        surveys.dispose()
        await finishLoading()
        expect(callback).not.toHaveBeenCalled()
    })

    it('does not retry by itself when a callback uses the API after a failed load', async () => {
        const { surveys, load, publishRemote, finishLoading } = await create()
        publishRemote()
        const loaded = vi.fn(() => {
            setTimeout(() => surveys.canRenderSurvey('survey'), 0)
        })
        surveys.onSurveysLoaded(loaded)
        await flush()
        await finishLoading(new Error('dropped'))
        await flush()
        await finishLoading(new Error('dropped'))
        await flush()
        expect(load).toHaveBeenCalledTimes(2)
        expect(loaded).toHaveBeenCalledOnce()
    })

    it('does not withhold definitions for longer than the request timeout while the script stalls', async () => {
        const { surveys, publishRemote } = await create()
        publishRemote()
        const callback = vi.fn()
        surveys.getSurveys(callback)
        await vi.advanceTimersByTimeAsync(9999)
        expect(callback).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(callback).toHaveBeenCalledWith([definition], { isLoaded: true })
        surveys.getSurveys(callback)
        await flush()
        expect(callback).toHaveBeenCalledTimes(2)
    })
})
