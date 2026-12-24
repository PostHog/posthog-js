import { SurveyManager } from '@posthog/browser-common/surveys-renderer'
import { Survey, SurveyType } from '@posthog/browser-common'
import type { ApiResponse } from '@posthog/browser-common'

import { BrowserSurveys, getSurveyRenderContext } from '../browser-surveys'
import Config from '../config'
import { SURVEYS, SURVEYS_ACTIVATED } from '../constants'
import type { PostHog } from '../posthog-core'
import type { CaptureResult } from '../types'
import { assignableWindow } from '../utils/globals'
import { createMockConfig, createMockPersistence, createMockPostHog } from './helpers/posthog-instance'
import { createSurveyEventReceiver } from './helpers/survey-event-receiver'
import { createSurveysClient } from './helpers/surveys-client'

const baseSurvey = {
    name: 'Survey',
    description: '',
    type: SurveyType.API,
    questions: [],
    linked_flag_key: null,
    targeting_flag_key: null,
    internal_targeting_flag_key: null,
    start_date: '2022-10-10T00:00:00.000Z',
    end_date: null,
}
const plainSurvey = { ...baseSurvey, id: 'plain', conditions: null } as unknown as Survey
const eventSurvey = {
    ...baseSurvey,
    id: 'event',
    conditions: { events: { values: [{ name: 'activate' }] } },
} as unknown as Survey
const actionSurvey = {
    ...baseSurvey,
    id: 'action',
    conditions: { actions: { values: [{ id: 1, name: 'upgrade', steps: [{ event: 'account_upgraded' }] }] } },
} as unknown as Survey

type LoadCallback = (error?: string | Event) => void

describe('loading the survey event receiver with surveys.js', () => {
    const originalExtensions = assignableWindow.__PosthogExtensions__
    let posthog: PostHog
    let surveys: BrowserSurveys
    let state: Record<string, any>
    let captureHooks: Set<Parameters<PostHog['_addCaptureHook']>[0]>
    let pendingLoads: LoadCallback[]
    let generateSurveys: ReturnType<typeof vi.fn>

    const newSurveysJs = () => ({ generateSurveys, createSurveyEventReceiver })
    // surveys.js as published before the receiver moved into it.
    const oldSurveysJs = () => ({ generateSurveys })
    const loader = vi.fn((_instance: PostHog, _kind: string, callback: LoadCallback) => {
        pendingLoads.push(callback)
    })
    const register = (extensions: Partial<NonNullable<typeof assignableWindow.__PosthogExtensions__>>) => {
        assignableWindow.__PosthogExtensions__ = { ...assignableWindow.__PosthogExtensions__, ...extensions }
    }

    const setup = (config: Partial<PostHog['config']> = {}) => {
        posthog = createMockPostHog({
            config: createMockConfig({ disable_surveys: false, ...config }),
            persistence: createMockPersistence({
                props: state,
                register: vi.fn((properties) => {
                    Object.assign(state, properties)
                    return true
                }),
                unregister: vi.fn((key) => {
                    delete state[key as string]
                }),
            }),
            get_property: vi.fn((key) => state[key]),
            get_session_id: vi.fn(() => 'session-1'),
            onSessionId: vi.fn(() => () => {}),
            onFeatureFlags: vi.fn(() => () => {}),
            _addCaptureHook: vi.fn((callback) => {
                captureHooks.add(callback)
                return () => captureHooks.delete(callback)
            }) as unknown as PostHog['_addCaptureHook'],
            _send_request: vi.fn(({ callback }: { callback?: (response: ApiResponse) => void }) =>
                callback?.({ statusCode: 200, json: { surveys: [] } })
            ) as unknown as PostHog['_send_request'],
            featureFlags: {
                onFeatureFlags: () => () => {},
                hasLoadedFlags: true,
                isFeatureEnabled: () => true,
                getFeatureFlag: () => true,
            } as unknown as PostHog['featureFlags'],
        })
        surveys = new BrowserSurveys(posthog)
        posthog.surveys = surveys
        posthog.getSurveys = surveys.getSurveys.bind(surveys)
        surveys.setup(createSurveysClient(posthog))
        surveys['_isSurveysEnabled'] = true
        surveys.loadIfEnabled()
    }

    const capture = (event: string) => {
        const payload = { event, properties: {} } as CaptureResult
        Array.from(captureHooks).forEach((hook) => hook(event, payload))
    }
    const matching = (): string[] => {
        let ids: string[] = []
        surveys.getActiveMatchingSurveys((active) => {
            ids = active.map(({ id }) => id)
        })
        return ids
    }

    beforeEach(() => {
        localStorage.clear()
        loader.mockClear()
        state = { [SURVEYS]: [plainSurvey, eventSurvey, actionSurvey] }
        captureHooks = new Set()
        pendingLoads = []
        generateSurveys = vi.fn(() => new SurveyManager(getSurveyRenderContext(posthog)!))
        assignableWindow.__PosthogExtensions__ = {
            loadExternalDependency: loader as any,
        }
    })

    afterEach(() => {
        surveys.dispose()
        assignableWindow.__PosthogExtensions__ = originalExtensions
        Config.DEBUG = false
        vi.restoreAllMocks()
    })

    it('observes events only once surveys.js has loaded', () => {
        setup()
        expect(loader).toHaveBeenCalledOnce()
        expect(surveys._surveyEventReceiver).toBeNull()
        expect(captureHooks.size).toBe(0)
        capture('activate')

        register(newSurveysJs())
        pendingLoads.shift()!()

        expect(matching()).toEqual(['plain'])
        capture('activate')
        capture('account_upgraded')
        expect(matching()).toEqual(['plain', 'event', 'action'])
        expect(loader).toHaveBeenCalledOnce()
    })

    it('restores an activation persisted by an earlier page of the same session', () => {
        Object.assign(state, { [SURVEYS_ACTIVATED]: ['event'], $surveys_activated_session: 'session-1' })
        setup()
        register(newSurveysJs())
        pendingLoads.shift()!()

        expect(matching()).toEqual(['plain', 'event'])
        surveys.reset()
        expect(matching()).toEqual(['plain'])
        expect(state[SURVEYS_ACTIVATED]).toEqual([])
    })

    it('uses bundled surveys code without a request', () => {
        register(newSurveysJs())
        setup()
        expect(loader).not.toHaveBeenCalled()
        capture('activate')
        expect(matching()).toEqual(['plain', 'event'])
    })

    it('works without event and action triggers when the served surveys.js predates the receiver', () => {
        const loaded = vi.fn()
        setup()
        surveys.onSurveysLoaded(loaded)
        const changed = vi.fn()
        surveys.onActiveMatchingSurveysChanged(changed)

        register(oldSurveysJs())
        pendingLoads.shift()!()

        expect(surveys._surveyEventReceiver).toBeNull()
        expect(loaded).toHaveBeenCalledWith(state[SURVEYS], { isLoaded: true })
        expect(changed).toHaveBeenCalledWith([plainSurvey], { isLoaded: true })
        capture('activate')
        expect(matching()).toEqual(['plain'])
        expect(surveys.canRenderSurvey('plain')).toEqual({ visible: true, disabledReason: undefined })
        expect(surveys.canRenderSurvey('event').visible).toBe(false)
        expect(() => surveys.reset()).not.toThrow()
        expect(() => surveys.dispose()).not.toThrow()
    })

    it('loads its own surveys.js when another core registered one without the receiver', () => {
        register(oldSurveysJs())
        setup()
        expect(loader).toHaveBeenCalledOnce()
        expect(generateSurveys).not.toHaveBeenCalled()

        register(newSurveysJs())
        pendingLoads.shift()!()

        expect(generateSurveys).toHaveBeenCalledOnce()
        capture('activate')
        expect(matching()).toEqual(['plain', 'event'])
    })

    it.each(['the load fails', 'there is no loader'])('falls back to that older surveys.js when %s', (reason) => {
        const canLoad = reason === 'the load fails'
        assignableWindow.__PosthogExtensions__ = {
            ...oldSurveysJs(),
            ...(canLoad && { loadExternalDependency: loader as any }),
        }
        const loaded = vi.fn()
        setup()
        surveys.onSurveysLoaded(loaded)
        pendingLoads.shift()?.('Loading of external scripts is disabled')

        expect(loader).toHaveBeenCalledTimes(canLoad ? 1 : 0)
        expect(loaded).toHaveBeenCalledWith(state[SURVEYS], { isLoaded: true })
        expect(matching()).toEqual(['plain'])
    })

    it('settles callbacks and can retry when surveys.js cannot be loaded', () => {
        const loaded = vi.fn()
        setup()
        surveys.onSurveysLoaded(loaded)
        pendingLoads.shift()!('blocked')
        expect(loaded).toHaveBeenLastCalledWith([], { isLoaded: false, error: 'Could not load surveys script' })
        expect(surveys.canRenderSurvey('plain').visible).toBe(false)

        surveys.loadIfEnabled()
        register(newSurveysJs())
        pendingLoads.shift()!()
        expect(loaded).toHaveBeenLastCalledWith(state[SURVEYS], { isLoaded: true })
        capture('activate')
        expect(matching()).toEqual(['plain', 'event'])
    })

    it('does not start a receiver when disposed while surveys.js is loading', () => {
        setup()
        surveys.dispose()
        register(newSurveysJs())
        pendingLoads.shift()!()
        expect(generateSurveys).not.toHaveBeenCalled()
        expect(captureHooks.size).toBe(0)
    })

    it('passes its own logger, so debug mode covers the trigger logs of surveys.js', () => {
        const create = vi.fn(createSurveyEventReceiver!)
        register({ generateSurveys, createSurveyEventReceiver: create })
        setup()
        const log = vi.spyOn(console, 'log').mockImplementation(() => {})
        const { logger } = create.mock.calls[0][2]!

        logger!.info('hidden')
        expect(log).not.toHaveBeenCalled()
        Config.DEBUG = true
        capture('activate')
        expect(log).toHaveBeenCalledWith(
            expect.stringContaining('[Surveys]'),
            'event name matched',
            expect.objectContaining({ event: 'activate' })
        )
    })
})
