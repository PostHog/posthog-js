/* oxlint-disable compat/compat -- Tests run in Node. */
// @vitest-environment jsdom
import './helpers/surveys-setup'
import type { Mock } from 'vitest'
import type { JSDOM } from 'jsdom'
declare const jsdom: JSDOM
import { createSurveyRenderContext } from './helpers/survey-render-context'
import type { MockSurveyRenderContext } from './helpers/survey-render-context'
import { act, fireEvent, render, renderHook } from '@testing-library/preact'
import { within } from '@testing-library/dom'
import {
    SurveyManager,
    FeedbackWidget,
    generateSurveys,
    renderFeedbackWidgetPreview,
    renderSurveysPreview,
    useHideSurveyOnURLChange,
    usePopupVisibility,
} from '../src/surveys-renderer'
import {
    getSurveyContainerClass,
    retrieveSurveyShadow,
    setInProgressSurveyState,
} from '../src/surveys/surveys-extension-utils'
import {
    DisplaySurveyType,
    SurveyPosition,
    SurveyQuestionBranchingType,
    SurveyQuestionType,
    SurveySchedule,
    SurveyType,
    SurveyWidgetType,
} from '../src/survey-constants'
import type { Survey } from '../src/types/surveys'

import { beforeEach } from 'vitest'
import Config from '../src/config'
import '@testing-library/jest-dom'
import * as Preact from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { SURVEY_IN_PROGRESS_PREFIX, SURVEY_LOGGER } from '../src/utils/survey-utils'

declare const global: any

const realTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
}

afterEach(() => {
    vi.useRealTimers()
    Object.assign(globalThis, realTimers)
})

describe('survey display logic', () => {
    beforeEach(() => {
        // we have to manually reset the DOM before each test
        document.getElementsByTagName('html')[0].innerHTML = ''
        localStorage.clear()
        vi.clearAllMocks()
    })

    test('retrieveSurveyShadow', () => {
        const surveyId = 'randomSurveyId'
        const { shadow } = retrieveSurveyShadow({ id: surveyId, appearance: {}, type: SurveyType.Popover })
        expect(shadow.mode).toBe('open')
        expect(shadow.host.className).toBe(`PostHogSurvey-${surveyId}`)
    })

    test('retrieveSurveyShadow keeps the survey clickable when a modal turns off pointer events on <body>', () => {
        // Radix-based modals set this on <body> while open; the host must not inherit it
        document.body.style.pointerEvents = 'none'
        try {
            const { shadow } = retrieveSurveyShadow({
                id: 'clickable-survey',
                appearance: {},
                type: SurveyType.Popover,
            })
            expect((shadow.host as HTMLElement).style.pointerEvents).toBe('auto')
        } finally {
            document.body.style.pointerEvents = ''
        }
    })

    const mockSurveys: Survey[] = [
        {
            id: 'testSurvey1',
            name: 'Test survey 1',
            description: 'Test survey description 1',
            type: SurveyType.Popover,
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: 'This is a question description',
                    descriptionContentType: 'text',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                    id: 'question-a',
                },
            ],
            appearance: null,
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
        },
    ]

    const host = createSurveyRenderContext({
        getSurveys: vi.fn().mockImplementation((callback) => callback(mockSurveys)),
        canCapture: true,
        capture: vi.fn().mockImplementation((eventName) => eventName),
        automaticDisplay: !false,
    })

    test('callSurveysAndEvaluateDisplayLogic runs on interval irrespective of url change', () => {
        vi.useFakeTimers()
        vi.spyOn(global, 'setInterval')
        // generateSurveys constructs a real SurveyManager, which attaches a 'languagechange'
        // window listener (see surveys.tsx). Left undisposed, that listener stays live for the
        // rest of the suite and fires on any later test's window.dispatchEvent(new
        // Event('languagechange')), even in an unrelated describe block.
        const surveyManager = generateSurveys(host, true)
        try {
            expect(host.getSurveys).toBeCalledTimes(1)
            expect(setInterval).toHaveBeenLastCalledWith(expect.any(Function), 1000)

            vi.advanceTimersByTime(1000)
            expect(host.getSurveys).toBeCalledTimes(2)
            expect(setInterval).toHaveBeenLastCalledWith(expect.any(Function), 1000)
        } finally {
            surveyManager?.dispose()
            vi.useRealTimers()
        }
    })
})

describe('usePopupVisibility', () => {
    const mockSurvey: Survey = {
        id: 'testSurvey1',
        name: 'Test survey 1',
        description: 'Test survey description 1',
        type: SurveyType.Popover,
        linked_flag_key: null,
        targeting_flag_key: null,
        internal_targeting_flag_key: null,
        questions: [
            {
                question: 'How satisfied are you with our newest product?',
                description: 'This is a question description',
                descriptionContentType: 'text',
                type: SurveyQuestionType.Rating,
                display: 'number',
                scale: 10,
                lowerBoundLabel: 'Not Satisfied',
                upperBoundLabel: 'Very Satisfied',
                id: 'question-a',
            },
        ],
        appearance: {},
        conditions: null,
        start_date: '2021-01-01T00:00:00.000Z',
        end_date: null,
        current_iteration: null,
        current_iteration_start_date: null,
        feature_flag_keys: null,
    }
    const host = createSurveyRenderContext({
        canCapture: true,
        capture: vi.fn().mockImplementation((eventName) => eventName),
    })

    const removeSurvey = vi.fn()

    test('should set isPopupVisible to true immediately if delay is 0', () => {
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false))
        expect(result.current.isPopupVisible).toBe(true)
    })

    test('should set isPopupVisible to true after delay', () => {
        vi.useFakeTimers()
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 1000, false, removeSurvey, false))
        expect(result.current.isPopupVisible).toBe(false)
        act(() => {
            vi.advanceTimersByTime(1000)
        })
        expect(result.current.isPopupVisible).toBe(true)
        vi.useRealTimers()
    })

    test('should hide popup when PHSurveyClosed event is dispatched', () => {
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false))
        act(() => {
            window.dispatchEvent(new CustomEvent('PHSurveyClosed', { detail: { surveyId: mockSurvey.id } }))
        })
        expect(result.current.isPopupVisible).toBe(false)
    })

    test('should show thank you message when survey is sent and handle auto disappear', () => {
        vi.useFakeTimers()
        mockSurvey.appearance = {
            displayThankYouMessage: true,
            autoDisappear: true,
            thankYouMessageHeader: 'Thank you!',
            thankYouMessageDescription: 'We appreciate your feedback.',
        }

        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false))
        act(() => {
            window.dispatchEvent(new CustomEvent('PHSurveySent', { detail: { surveyId: mockSurvey.id } }))
        })

        expect(result.current.isSurveySent).toBe(true)
        expect(result.current.isPopupVisible).toBe(true)

        act(() => {
            vi.advanceTimersByTime(5000)
        })

        expect(result.current.isPopupVisible).toBe(false)
        vi.useRealTimers()
    })

    test('should clean up event listeners and timers on unmount', () => {
        vi.useFakeTimers()
        const { unmount } = renderHook(() => usePopupVisibility(mockSurvey, host, 1000, false, removeSurvey, false))
        const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')

        unmount()

        expect(removeEventListenerSpy).toHaveBeenCalledWith('PHSurveyClosed', expect.any(Function))
        expect(removeEventListenerSpy).toHaveBeenCalledWith('PHSurveySent', expect.any(Function))
        vi.useRealTimers()
    })

    test('should set isPopupVisible to true if isPreviewMode is true', () => {
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 1000, true, removeSurvey, false))
        expect(result.current.isPopupVisible).toBe(true)
    })

    test('should set isPopupVisible to true after a delay of 500 milliseconds', () => {
        vi.useFakeTimers()
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, host, 500, false, removeSurvey, false))
        expect(result.current.isPopupVisible).toBe(false)
        act(() => {
            vi.advanceTimersByTime(500)
        })
        expect(result.current.isPopupVisible).toBe(true)
        vi.useRealTimers()
    })

    test('should not throw an error if posthog is undefined', () => {
        const { result } = renderHook(() => usePopupVisibility(mockSurvey, undefined, 0, false, removeSurvey, false))
        expect(result.current.isPopupVisible).toBe(true)
    })

    test('should clean up event listeners on unmount when delay is 0', () => {
        const { unmount } = renderHook(() => usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false))
        const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener')

        unmount()

        expect(removeEventListenerSpy).toHaveBeenCalledWith('PHSurveyClosed', expect.any(Function))
        expect(removeEventListenerSpy).toHaveBeenCalledWith('PHSurveySent', expect.any(Function))
    })

    test('should dispatch PHSurveyShown event when survey is shown', () => {
        const dispatchEventSpy = vi.spyOn(window, 'dispatchEvent')
        renderHook(() => usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false))

        expect(dispatchEventSpy).toHaveBeenCalledWith(new Event('PHSurveyShown'))
    })

    test('should handle multiple surveys with overlapping conditions', () => {
        vi.useFakeTimers()
        const mockSurvey2 = { ...mockSurvey, id: 'testSurvey2', name: 'Test survey 2' } as Survey
        const { result: result1 } = renderHook(() =>
            usePopupVisibility(mockSurvey, host, 0, false, removeSurvey, false)
        )
        const { result: result2 } = renderHook(() =>
            usePopupVisibility(mockSurvey2, host, 500, false, removeSurvey, false)
        )

        expect(result1.current.isPopupVisible).toBe(true)
        expect(result2.current.isPopupVisible).toBe(false)

        act(() => {
            vi.advanceTimersByTime(500)
        })

        expect(result2.current.isPopupVisible).toBe(true)
        vi.useRealTimers()
    })
})

describe('usePopupVisibility close animation path', () => {
    const mockSurvey: Survey = {
        id: 'testSurvey1',
        name: 'Test survey 1',
        description: 'Test survey description 1',
        type: SurveyType.Popover,
        linked_flag_key: null,
        targeting_flag_key: null,
        internal_targeting_flag_key: null,
        questions: [
            {
                question: 'How satisfied are you with our newest product?',
                description: 'This is a question description',
                descriptionContentType: 'text',
                type: SurveyQuestionType.Rating,
                display: 'number',
                scale: 10,
                lowerBoundLabel: 'Not Satisfied',
                upperBoundLabel: 'Very Satisfied',
                id: 'question-a',
            },
        ],
        appearance: {},
        conditions: null,
        start_date: '2021-01-01T00:00:00.000Z',
        end_date: null,
        current_iteration: null,
        current_iteration_start_date: null,
        feature_flag_keys: null,
    }
    const host = createSurveyRenderContext({
        canCapture: true,
        capture: vi.fn().mockImplementation((eventName) => eventName),
    })
    const removeSurvey = vi.fn()

    const renderWithContainer = (container?: HTMLElement) =>
        renderHook(() =>
            usePopupVisibility(
                mockSurvey,
                host,
                0,
                false,
                removeSurvey,
                true,
                container ? ({ current: container } as any) : undefined
            )
        )

    const attachedContainer = () => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        return container
    }

    beforeEach(() => {
        removeSurvey.mockClear()
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    test('tears down synchronously when there is no container ref to animate', () => {
        const { result } = renderWithContainer()
        expect(result.current.isPopupVisible).toBe(true)

        act(() => {
            result.current.hidePopupWithAnimation()
        })

        expect(result.current.isPopupVisible).toBe(false)
        expect(removeSurvey).toHaveBeenCalledTimes(1)
    })

    test('fades the container out without removing it, then unmounts once the fade has run', () => {
        const container = attachedContainer()
        const { result } = renderWithContainer(container)

        act(() => {
            result.current.hidePopupWithAnimation()
        })

        // The container is faded out via a scoped opacity transition — NOT removed,
        // and the popup stays mounted until the fade has had time to run.
        expect(container.parentNode).not.toBeNull()
        expect(container.style.opacity).toBe('0')
        expect(container.style.transition).toContain('opacity')
        expect(result.current.isPopupVisible).toBe(true)
        expect(removeSurvey).not.toHaveBeenCalled()

        act(() => {
            vi.advanceTimersByTime(1000)
        })

        expect(result.current.isPopupVisible).toBe(false)
        expect(removeSurvey).toHaveBeenCalledTimes(1)
    })

    test('never calls document.startViewTransition (no full-page snapshot on heavy pages)', () => {
        const startViewTransition = vi.fn()
        Object.defineProperty(document, 'startViewTransition', {
            configurable: true,
            writable: true,
            value: startViewTransition,
        })

        const { result } = renderWithContainer(attachedContainer())
        act(() => {
            result.current.hidePopupWithAnimation()
            vi.advanceTimersByTime(1000)
        })

        // The whole point of the fix: closing a survey must not snapshot the page.
        expect(startViewTransition).not.toHaveBeenCalled()
        expect(result.current.isPopupVisible).toBe(false)

        delete document.startViewTransition
    })

    test('does not tear down twice on repeated close calls', () => {
        const { result } = renderWithContainer(attachedContainer())

        act(() => {
            result.current.hidePopupWithAnimation()
            // A second close while the first is still animating.
            result.current.hidePopupWithAnimation()
            vi.advanceTimersByTime(1000)
        })

        expect(removeSurvey).toHaveBeenCalledTimes(1)
    })

    test('a no-container close does not leave the close guard stuck for a later close', () => {
        // The no-container path tears down synchronously with no settle timer, so it
        // must not raise the in-flight guard — otherwise a popup that is shown again
        // (e.g. a tab widget re-shown on a URL match) can never be closed a second time.
        const { result } = renderWithContainer()

        act(() => {
            result.current.hidePopupWithAnimation()
        })
        expect(result.current.isPopupVisible).toBe(false)
        expect(removeSurvey).toHaveBeenCalledTimes(1)

        // The same hook instance shows the popup again.
        act(() => {
            result.current.setIsPopupVisible(true)
        })
        expect(result.current.isPopupVisible).toBe(true)

        // The second close must still tear down — the guard was not left stuck.
        act(() => {
            result.current.hidePopupWithAnimation()
        })
        expect(result.current.isPopupVisible).toBe(false)
        expect(removeSurvey).toHaveBeenCalledTimes(2)
    })
})

describe('SurveyManager', () => {
    let host: MockSurveyRenderContext
    let surveyManager: SurveyManager
    let mockSurveys: Survey[]
    // Several nested describes/tests below construct their own SurveyManager and reassign
    // `surveyManager`, overwriting the reference to any previous instance. Since SurveyManager
    // attaches a 'languagechange' window listener on construction, an overwritten instance's
    // listener stays attached unless disposed — createSurveyManager tracks every instance so
    // the outer afterEach can dispose all of them, not just whichever one `surveyManager`
    // currently points to.
    let createdSurveyManagers: SurveyManager[] = []
    const createSurveyManager = (instance: MockSurveyRenderContext): SurveyManager => {
        const manager = new SurveyManager(instance)
        createdSurveyManagers.push(manager)
        return manager
    }
    const flagsResponse = {
        featureFlags: {
            'linked-flag-key': true,
            'survey-targeting-flag-key': true,
            'linked-flag-key2': true,
            'survey-targeting-flag-key2': false,
            'enabled-internal-targeting-flag-key': true,
            'disabled-internal-targeting-flag-key': false,
        },
        surveys: true,
    }

    beforeEach(() => {
        mockSurveys = [
            {
                id: 'testSurvey1',
                name: 'Test survey 1',
                description: 'Test survey description 1',
                type: SurveyType.Popover,
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
                questions: [
                    {
                        question: 'How satisfied are you with our newest product?',
                        description: 'This is a question description',
                        descriptionContentType: 'text',
                        type: SurveyQuestionType.Rating,
                        display: 'number',
                        scale: 10,
                        lowerBoundLabel: 'Not Satisfied',
                        upperBoundLabel: 'Very Satisfied',
                        id: 'question-a',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
            },
        ]

        host = createSurveyRenderContext({
            canCapture: true,
            capture: vi.fn(),
            hasLoadedFlags: true,
            getFlag: vi.fn().mockImplementation((featureFlag) => flagsResponse.featureFlags[featureFlag]),
            isFlagEnabled: vi.fn().mockImplementation((featureFlag) => flagsResponse.featureFlags[featureFlag]),
            getSurveys: vi.fn().mockImplementation((callback) => callback(mockSurveys)),
        })

        surveyManager = createSurveyManager(host)
    })

    afterEach(() => {
        // Dispose every SurveyManager constructed during the test (see createSurveyManager
        // above), not just the current value of `surveyManager` — otherwise listeners from
        // overwritten instances stay attached and fire on later tests'
        // window.dispatchEvent(new Event('languagechange')), hitting a stale host whose
        // mocks may no longer exist. try/catch per instance so one throwing dispose() (e.g. a
        // mocked-out dependency from that specific test) doesn't abort the forEach and skip
        // disposing the rest.
        createdSurveyManagers.forEach((manager) => {
            try {
                manager.dispose()
            } catch {
                // best-effort cleanup; a failure here shouldn't fail the test or block
                // disposing the remaining tracked managers
            }
        })
        createdSurveyManagers = []
    })

    test('callSurveysAndEvaluateDisplayLogic should handle a single popover survey correctly', () => {
        const handlePopoverSurveyMock = vi
            .spyOn(surveyManager as any, 'handlePopoverSurvey')
            .mockImplementation(() => {})

        surveyManager.callSurveysAndEvaluateDisplayLogic()

        expect(host.getSurveys).toHaveBeenCalled()
        expect(handlePopoverSurveyMock).toHaveBeenCalledWith(mockSurveys[0], undefined, {
            resumeDelayFromActivation: true,
            waitForModalToClose: true,
        })
    })

    test('should initialize surveyInFocus correctly', () => {
        expect(surveyManager).toBeDefined()
        expect(typeof surveyManager.getTestAPI().addSurveyToFocus).toBe('function')
        expect(typeof surveyManager.getTestAPI().removeSurveyFromFocus).toBe('function')
        expect(typeof surveyManager.callSurveysAndEvaluateDisplayLogic).toBe('function')
        expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
    })

    test('addSurveyToFocus should add survey ID to surveyInFocus', () => {
        surveyManager.getTestAPI().addSurveyToFocus({ id: 'survey1' })
        expect(surveyManager.getTestAPI().surveyInFocus).toEqual('survey1')
    })

    test('removeSurveyFromFocus should remove survey ID from surveyInFocus', () => {
        surveyManager.getTestAPI().addSurveyToFocus({ id: 'survey1' })
        surveyManager.getTestAPI().removeSurveyFromFocus({ id: 'survey1', appearance: {}, type: SurveyType.Popover })
        expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
    })

    it('should only display one popover survey if multiple popovers are eligible', () => {
        const anotherPopover = { ...mockSurveys[0], id: 'popover-2' }

        host.getSurveys = vi.fn((callback) => callback([mockSurveys[0], anotherPopover]))

        const handlePopoverSurveySpy = vi.spyOn(surveyManager as any, 'handlePopoverSurvey')
        const addSurveyToFocusSpy = vi.spyOn(surveyManager as any, '_addSurveyToFocus')

        surveyManager.callSurveysAndEvaluateDisplayLogic(true)

        expect(host.getSurveys).toHaveBeenCalled()

        // First popover should be handled
        expect(handlePopoverSurveySpy).toHaveBeenCalledWith(mockSurveys[0], undefined, {
            resumeDelayFromActivation: true,
            waitForModalToClose: true,
        })
        expect(addSurveyToFocusSpy).toHaveBeenCalledWith(mockSurveys[0])
        expect(surveyManager.getTestAPI().surveyInFocus).toBe(mockSurveys[0].id)

        // Call the function again to check that the second popover is not handled
        surveyManager.callSurveysAndEvaluateDisplayLogic(true)

        // Second popover should NOT be handled as one is already in focus
        expect(handlePopoverSurveySpy).not.toHaveBeenCalledWith(anotherPopover, undefined, {
            resumeDelayFromActivation: true,
            waitForModalToClose: true,
        })

        // Ensure only called once for the first popover
        expect(handlePopoverSurveySpy).toHaveBeenCalledTimes(1)
        expect(addSurveyToFocusSpy).toHaveBeenCalledTimes(1)
    })

    describe('re-validates eligibility when the popover delay elapses', () => {
        const INTERNAL_FLAG = 'enabled-internal-targeting-flag-key'

        const makeDelayedSurvey = (id: string): Survey => ({
            ...mockSurveys[0],
            id,
            internal_targeting_flag_key: INTERNAL_FLAG,
            appearance: { surveyPopupDelaySeconds: 30 },
        })

        const setInternalFlagEnabled = (enabled: boolean): void => {
            host.isFlagEnabled = vi
                .fn()
                .mockImplementation((key: string) =>
                    key === INTERNAL_FLAG ? enabled : (flagsResponse.featureFlags as Record<string, boolean>)[key]
                )
        }

        afterEach(() => {
            vi.useRealTimers()
        })

        it('does not display a survey that became ineligible during the delay (delay re-check)', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('delayed-survey-recheck')
            host.getSurveys = vi.fn((cb) => cb([survey]))
            setInternalFlagEnabled(true)

            // queued while eligible: focus claimed, timer pending, not yet shown
            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)

            // identify() during the delay reloads flags; the internal targeting flag is now false
            setInternalFlagEnabled(false)

            vi.advanceTimersByTime(30000)

            // the survey is dropped instead of shown: focus released, timer cleared
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
        })

        it('still displays a survey that stays eligible through the delay (regression guard)', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('delayed-survey-eligible')
            host.getSurveys = vi.fn((cb) => cb([survey]))
            setInternalFlagEnabled(true)

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)

            vi.advanceTimersByTime(30000)

            // shown: focus is retained (released only on dismiss/close), pending timer consumed
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
        })

        it('cancels a pending survey when a later evaluation cycle finds it ineligible', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('delayed-survey-cancel')
            host.getSurveys = vi.fn((cb) => cb([survey]))
            setInternalFlagEnabled(true)

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)

            // flag flips, then the 1s evaluation cycle runs again before the delay elapses
            setInternalFlagEnabled(false)
            surveyManager.callSurveysAndEvaluateDisplayLogic(true)

            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
        })
    })

    describe('resumes the popup delay across navigations', () => {
        const makeDelayedSurvey = (id: string, delaySeconds: number): Survey => ({
            ...mockSurveys[0],
            id,
            conditions: { actions: null, cancelEvents: null, events: { values: [{ name: 'trigger_event' }] } },
            appearance: { surveyPopupDelaySeconds: delaySeconds },
        })

        // The trigger records when it fired; handlePopoverSurvey reads that through the event
        // receiver to compute the remaining wait instead of restarting a fresh countdown.
        const stubEventReceiver = (surveyId: string, activatedAt: number | undefined): void => {
            host.eventReceiver = {
                register: vi.fn(),
                reset: vi.fn(),
                dispose: vi.fn(),
                getSurveys: () => [surveyId],
                getActivationTimestamp: () => activatedAt,
            }
        }

        afterEach(() => {
            vi.useRealTimers()
        })

        it('waits only the remaining delay when the survey was triggered on an earlier page', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('resume-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            // triggered 40s ago, so only 20s of the 60s delay should remain
            stubEventReceiver(survey.id, Date.now() - 40_000)

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)

            // the full 60s has not elapsed, but the remaining 20s has → shown
            vi.advanceTimersByTime(19_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)
            vi.advanceTimersByTime(1_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        it('shows immediately when the delay already elapsed on an earlier page', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('elapsed-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            stubEventReceiver(survey.id, Date.now() - 90_000) // 90s ago > 60s delay

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            // no pending timer: rendered right away
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        it('waits the full delay when no activation time is recorded', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('no-timestamp-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            stubEventReceiver(survey.id, undefined)

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            vi.advanceTimersByTime(59_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)
            vi.advanceTimersByTime(1_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        it('waits the full delay when an older core bundle has no activation timestamp method', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('older-core-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            host.eventReceiver = { getSurveys: () => [survey.id] } as MockSurveyRenderContext['eventReceiver']

            expect(() => surveyManager.callSurveysAndEvaluateDisplayLogic(true)).not.toThrow()
            vi.advanceTimersByTime(60_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        // An explicit displaySurvey() call honors its own `ignoreDelay` option, so it must never
        // shortcut the wait using an activation the display loop recorded.
        it('waits the full delay for an explicit display call even when the trigger fired long ago', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('explicit-display-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            stubEventReceiver(survey.id, Date.now() - 90_000)

            surveyManager.handlePopoverSurvey(survey)

            vi.advanceTimersByTime(59_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)
            vi.advanceTimersByTime(1_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        it('never waits longer than the configured delay when the clock moved backwards', () => {
            vi.useFakeTimers()
            const survey = makeDelayedSurvey('clock-skew-survey', 60)
            host.getSurveys = vi.fn((cb) => cb([survey]))
            // stamped in the future, so the naive elapsed time is negative
            stubEventReceiver(survey.id, Date.now() + 600_000)

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            vi.advanceTimersByTime(60_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })
    })

    describe('waits for an open modal dialog to close before showing a popover', () => {
        // Radix-based modals (shadcn/ui) set this on <body> while open
        const openModal = (): void => {
            document.body.style.pointerEvents = 'none'
        }
        const closeModal = (): void => {
            document.body.style.pointerEvents = ''
        }

        beforeEach(() => {
            closeModal()
        })

        afterEach(() => {
            closeModal()
            vi.useRealTimers()
        })

        it('holds back a popover while a modal is open and shows it once the modal closes', () => {
            const handlePopoverSurveySpy = vi.spyOn(surveyManager as any, 'handlePopoverSurvey')

            openModal()
            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(handlePopoverSurveySpy).not.toHaveBeenCalled()
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
            expect(document.querySelector(getSurveyContainerClass(mockSurveys[0], true))).toBeNull()

            closeModal()
            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(handlePopoverSurveySpy).toHaveBeenCalledWith(mockSurveys[0], undefined, {
                resumeDelayFromActivation: true,
                waitForModalToClose: true,
            })
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(mockSurveys[0].id)
            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(true)
        })

        it('still renders widget surveys while a modal is open', () => {
            const widget = {
                ...mockSurveys[0],
                id: 'tab-widget',
                type: SurveyType.Widget,
                appearance: { widgetType: SurveyWidgetType.Tab },
            }
            host.getSurveys = vi.fn((cb) => cb([widget]))
            const handleWidgetSpy = vi.spyOn(surveyManager as any, '_handleWidget').mockImplementation(() => {})

            openModal()
            surveyManager.callSurveysAndEvaluateDisplayLogic(true)

            expect(handleWidgetSpy).toHaveBeenCalledWith(widget)
        })

        it('keeps a delayed popover queued if a modal opened during the delay, then shows it without restarting the delay', () => {
            vi.useFakeTimers()
            const survey = {
                ...mockSurveys[0],
                id: 'delayed-modal-survey',
                appearance: { surveyPopupDelaySeconds: 10 },
            }
            host.getSurveys = vi.fn((cb) => cb([survey]))

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)

            openModal()
            vi.advanceTimersByTime(10_000)
            // not shown, still pending and still holding focus so no other popover jumps in
            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(false)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)

            vi.advanceTimersByTime(5_000)
            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(false)

            closeModal()
            vi.advanceTimersByTime(1_000)
            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(true)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
        })

        it('logs the wait for a modal once, not on every re-check', () => {
            vi.useFakeTimers()
            const infoSpy = vi.spyOn(SURVEY_LOGGER, 'info')
            const survey = { ...mockSurveys[0], id: 'logged-modal-survey', appearance: { surveyPopupDelaySeconds: 10 } }
            host.getSurveys = vi.fn((cb) => cb([survey]))

            try {
                surveyManager.callSurveysAndEvaluateDisplayLogic(true)
                openModal()
                // the delay runs out, then the survey re-checks every second for 5 more seconds
                vi.advanceTimersByTime(15_000)

                const waitLogs = infoSpy.mock.calls.filter(([message]) => String(message).startsWith('A modal is open'))
                expect(waitLogs).toHaveLength(1)
            } finally {
                infoSpy.mockRestore()
            }
        })

        it('can still cancel a popover that is waiting for a modal to close', () => {
            vi.useFakeTimers()
            const survey = { ...mockSurveys[0], id: 'cancel-modal-survey', appearance: { surveyPopupDelaySeconds: 10 } }
            host.getSurveys = vi.fn((cb) => cb([survey]))

            surveyManager.callSurveysAndEvaluateDisplayLogic(true)
            openModal()
            vi.advanceTimersByTime(10_000)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(true)

            surveyManager.cancelSurvey(survey.id)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)

            closeModal()
            vi.advanceTimersByTime(1_000)
            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(false)
        })

        describe('a popover targeted at content inside the open dialog', () => {
            // Such a survey only qualifies while the dialog is open, so waiting for the dialog to
            // close would mean it never shows.
            const surveyInsideDialog = (appearance: Survey['appearance'] = {}): Survey => ({
                ...mockSurveys[0],
                id: 'in-dialog-survey',
                appearance,
                conditions: { selector: '#billing-dialog .pay', events: null, actions: null, cancelEvents: null },
            })

            beforeEach(() => {
                // Radix renders the dialog content with role="dialog" and no aria-modal
                const dialog = document.createElement('div')
                dialog.id = 'billing-dialog'
                dialog.setAttribute('role', 'dialog')
                dialog.innerHTML = '<button class="pay">Pay</button>'
                document.body.appendChild(dialog)
                openModal()
            })

            afterEach(() => {
                document.getElementById('billing-dialog')?.remove()
            })

            it('shows straight away', () => {
                const survey = surveyInsideDialog()
                host.getSurveys = vi.fn((cb) => cb([survey]))

                surveyManager.callSurveysAndEvaluateDisplayLogic(true)

                expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
                expect(surveyManager.getTestAPI().surveyIsRendered).toBe(true)
            })

            it('shows when its delay runs out while the dialog is still open', () => {
                vi.useFakeTimers()
                const survey = surveyInsideDialog({ surveyPopupDelaySeconds: 10 })
                host.getSurveys = vi.fn((cb) => cb([survey]))

                surveyManager.callSurveysAndEvaluateDisplayLogic(true)
                expect(surveyManager.getTestAPI().surveyInFocus).toBe(survey.id)
                expect(surveyManager.getTestAPI().surveyIsRendered).toBe(false)

                vi.advanceTimersByTime(10_000)
                expect(surveyManager.getTestAPI().surveyIsRendered).toBe(true)
                expect(surveyManager.getTestAPI().surveyTimeouts.has(survey.id)).toBe(false)
            })
        })

        it('shows an explicitly displayed survey straight away, even with a modal open', () => {
            openModal()
            surveyManager.handlePopoverSurvey(mockSurveys[0])

            expect(surveyManager.getTestAPI().surveyIsRendered).toBe(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(mockSurveys[0].id)
        })
    })

    describe('waits for feature flags to load before trusting the internal targeting flag', () => {
        // Regression guard: a recurring survey re-showed and recorded a duplicate response because
        // the display loop read a stale-but-eligible cached internal targeting flag on a quick
        // revisit, before /flags reflected the just-recorded response.
        const INTERNAL_FLAG = 'enabled-internal-targeting-flag-key'

        const makeGatedSurvey = (): Survey => ({
            ...mockSurveys[0],
            id: 'internal-flag-gated-survey',
            schedule: SurveySchedule.Recurring,
            internal_targeting_flag_key: INTERNAL_FLAG,
            conditions: null,
        })

        it('is not eligible while flags have not loaded, even when the cached flag says eligible', () => {
            host.hasLoadedFlags = false
            const result = surveyManager.checkSurveyEligibility(makeGatedSurvey())
            expect(result.eligible).toBe(false)
            expect(result.reason).toContain('Feature flags have not loaded yet')
        })

        it('is eligible once flags have loaded and the internal flag is enabled', () => {
            host.hasLoadedFlags = true
            const result = surveyManager.checkSurveyEligibility(makeGatedSurvey())
            expect(result.eligible).toBe(true)
        })

        it('still bypasses the internal flag for repeatable surveys before flags load', () => {
            host.hasLoadedFlags = false
            const result = surveyManager.checkSurveyEligibility({
                ...makeGatedSurvey(),
                schedule: SurveySchedule.Always,
            })
            expect(result.eligible).toBe(true)
        })
    })

    describe('reports when capturing is opted out', () => {
        it('is not eligible to display, and names the reason', () => {
            host.canCapture = false
            const result = surveyManager.checkSurveyDisplayEligibility(mockSurveys[0])
            expect(result.eligible).toBe(false)
            expect(result.reason).toBe('PostHog is not capturing, so a survey response cannot be recorded')
        })

        it('stays eligible to display while capturing is on', () => {
            host.canCapture = true
            expect(surveyManager.checkSurveyDisplayEligibility(mockSurveys[0]).eligible).toBe(true)
        })

        it('keeps the survey out of the display loop', () => {
            host.canCapture = false
            const handlePopoverSurveyMock = vi
                .spyOn(surveyManager as any, 'handlePopoverSurvey')
                .mockImplementation(() => {})

            surveyManager.callSurveysAndEvaluateDisplayLogic()

            expect(handlePopoverSurveyMock).not.toHaveBeenCalled()
        })

        // A tab widget draws its own trigger, so it stays mounted until something removes it.
        // Filtering it out of the display loop is not enough: the button stays on screen and opens
        // a survey whose answer capture() then drops.
        it('removes a tab widget that is already on screen', () => {
            const widgetSurvey: Survey = {
                ...mockSurveys[0],
                id: 'tabWidgetSurvey',
                type: SurveyType.Widget,
                appearance: { widgetType: SurveyWidgetType.Tab },
            }
            const originalGetSurveys = host.getSurveys
            host.getSurveys = vi.fn((callback: (surveys: Survey[]) => void) => callback([widgetSurvey]))
            const container = getSurveyContainerClass(widgetSurvey, true)

            try {
                host.canCapture = true
                surveyManager.callSurveysAndEvaluateDisplayLogic()
                expect(document.querySelector(container)).not.toBeNull()

                host.canCapture = false
                surveyManager.callSurveysAndEvaluateDisplayLogic()
                expect(document.querySelector(container)).toBeNull()
            } finally {
                host.getSurveys = originalGetSurveys
                document.querySelector(container)?.remove()
            }
        })

        it('does not open a tab clicked after opt-out but before the next display poll', () => {
            const isCapturing = vi.fn(() => true)
            Object.defineProperty(host, 'canCapture', { get: isCapturing, configurable: true })
            const widgetSurvey: Survey = {
                ...mockSurveys[0],
                type: SurveyType.Widget,
                appearance: { widgetType: SurveyWidgetType.Tab, widgetLabel: 'Feedback' },
            }
            const { container, getByRole } = render(
                Preact.createElement(FeedbackWidget, { survey: widgetSurvey, posthog: host as MockSurveyRenderContext })
            )
            isCapturing.mockReturnValue(false)

            fireEvent.click(getByRole('button', { name: 'Feedback' }))

            expect(container.querySelector('.survey-form')).toBeNull()
            isCapturing.mockReturnValue(true)
            fireEvent.click(getByRole('button', { name: 'Feedback' }))
            expect(container.querySelector('.survey-form')).not.toBeNull()
        })

        // Regression guard: the capture gate must stay out of the public discovery result. Custom
        // integrations find API surveys through getActiveMatchingSurveys and record responses with
        // their own backend, where PostHog's capture state says nothing about what can be recorded.
        it('still returns the survey from getActiveMatchingSurveys', () => {
            host.canCapture = false
            const callback = vi.fn()
            surveyManager.getActiveMatchingSurveys(callback)
            expect(callback).toHaveBeenCalledWith([mockSurveys[0]])
        })

        it('checkSurveyEligibility stays eligible so discovery is unaffected', () => {
            host.canCapture = false
            expect(surveyManager.checkSurveyEligibility(mockSurveys[0]).eligible).toBe(true)
        })
    })

    describe('warns when advanced_disable_feature_flags hides a survey', () => {
        const makeFlagGatedSurvey = (): Survey => ({
            ...mockSurveys[0],
            id: 'flag-gated-survey',
            targeting_flag_key: 'survey-targeting-flag-key2',
        })

        let consoleWarn: ReturnType<typeof vi.spyOn>

        beforeEach(() => {
            Config.DEBUG = true
            consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        })

        afterEach(() => {
            Config.DEBUG = false
            consoleWarn.mockRestore()
        })

        it('names the survey-only escape hatch, once per instance', () => {
            host.featureFlagEvaluation = false

            expect(surveyManager.checkSurveyEligibility(makeFlagGatedSurvey()).eligible).toBe(false)
            surveyManager.checkSurveyEligibility(makeFlagGatedSurvey())

            expect(consoleWarn).toHaveBeenCalledTimes(1)
            expect(consoleWarn.mock.calls[0].join(' ')).toContain('advanced_only_evaluate_survey_feature_flags')
        })

        it('stays quiet when debug logging is disabled', () => {
            Config.DEBUG = false
            host.featureFlagEvaluation = false

            expect(surveyManager.checkSurveyEligibility(makeFlagGatedSurvey()).eligible).toBe(false)
            expect(consoleWarn).not.toHaveBeenCalled()
        })

        it('stays quiet when a survey flag is false and flags are enabled', () => {
            expect(surveyManager.checkSurveyEligibility(makeFlagGatedSurvey()).eligible).toBe(false)
            expect(consoleWarn).not.toHaveBeenCalled()
        })
    })

    describe('respects the event trigger condition (issue #2501)', () => {
        const EVENT_GATED_SURVEY_ID = 'event-gated-survey'

        const makeEventGatedSurvey = (): Survey => ({
            ...mockSurveys[0],
            id: EVENT_GATED_SURVEY_ID,
            conditions: { actions: null, cancelEvents: null, events: { values: [{ name: 'survey_trigger_event' }] } },
        })

        const setActivatedSurveys = (surveyIds: string[]): void => {
            host.eventReceiver = {
                register: vi.fn(),
                reset: vi.fn(),
                dispose: vi.fn(),
                getActivationTimestamp: vi.fn(),
                getSurveys: () => surveyIds,
            }
        }

        it('is not renderable until the trigger event has fired', () => {
            setActivatedSurveys([])
            const result = surveyManager.checkSurveyRenderability(makeEventGatedSurvey())
            expect(result.eligible).toBe(false)
        })

        it('becomes renderable once the trigger event has fired', () => {
            setActivatedSurveys([EVENT_GATED_SURVEY_ID])
            const result = surveyManager.checkSurveyRenderability(makeEventGatedSurvey())
            expect(result.eligible).toBe(true)
        })

        it('is unaffected for surveys without an event/action trigger', () => {
            setActivatedSurveys([])
            const result = surveyManager.checkSurveyRenderability({ ...mockSurveys[0], conditions: null })
            expect(result.eligible).toBe(true)
        })

        // Regression guard: the trigger gate must live only in checkSurveyRenderability, not in
        // checkSurveyEligibility, so explicit displaySurvey('id') calls are not silently suppressed.
        it('checkSurveyEligibility stays eligible for an event-gated survey whose trigger has not fired', () => {
            setActivatedSurveys([])
            const result = surveyManager.checkSurveyEligibility(makeEventGatedSurvey())
            expect(result.eligible).toBe(true)
        })
    })

    test('callSurveysAndEvaluateDisplayLogic should handle popup surveys correctly', () => {
        const handlePopoverSurveyMock = vi
            .spyOn(surveyManager as any, 'handlePopoverSurvey')
            .mockImplementation(() => {})
        const handleWidgetMock = vi.spyOn(surveyManager as any, '_handleWidget').mockImplementation(() => {})
        const manageWidgetSelectorListener = vi
            .spyOn(surveyManager as any, '_manageWidgetSelectorListener')
            .mockImplementation(() => {})

        surveyManager.callSurveysAndEvaluateDisplayLogic()

        expect(host.getSurveys).toHaveBeenCalled()
        expect(handlePopoverSurveyMock).toHaveBeenCalledWith(mockSurveys[0], undefined, {
            resumeDelayFromActivation: true,
            waitForModalToClose: true,
        })
        expect(handleWidgetMock).not.toHaveBeenCalled()
        expect(manageWidgetSelectorListener).not.toHaveBeenCalled()
    })

    test('handleWidget should render the widget correctly', () => {
        // Add a minimal widget survey to the mock surveys array
        mockSurveys.push({
            id: 'widgetSurvey1',
            name: 'Widget Survey',
            description: 'A widget survey',
            type: SurveyType.Widget,
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
            questions: [],
            appearance: { widgetType: SurveyWidgetType.Tab }, // Specify widget type
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
        })
        const mockSurvey = mockSurveys[1]
        const handleWidgetSpy = vi.spyOn(surveyManager as any, '_handleWidget')
        surveyManager.getTestAPI().handleWidget(mockSurvey) // Call the actual method
        expect(handleWidgetSpy).toHaveBeenCalledWith(mockSurvey)
        // We can add more specific assertions here if needed, e.g., checking if the shadow DOM was created
        // For now, just ensuring it was called seems sufficient for this test's scope.
    })

    test('manageWidgetSelectorListener should be called for selector widgets', () => {
        const mockSurvey: Survey = {
            id: 'selectorWidgetSurvey',
            name: 'Selector Widget Survey',
            description: 'A selector widget survey',
            type: SurveyType.Widget,
            questions: [],
            appearance: {
                widgetType: SurveyWidgetType.Selector,
                widgetSelector: '.my-selector',
            },
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
        }
        host.getSurveys = vi.fn((callback) => callback([mockSurvey]))
        document.body.innerHTML = '<div class="my-selector">Click Me</div>'

        const manageWidgetSelectorListenerSpy = vi.spyOn(surveyManager as any, '_manageWidgetSelectorListener')

        surveyManager.callSurveysAndEvaluateDisplayLogic()

        expect(manageWidgetSelectorListenerSpy).toHaveBeenCalledWith(mockSurvey, '.my-selector')
    })

    it('does not tear down an open selector-widget survey when its trigger element unmounts (issue #2036)', async () => {
        const survey = {
            id: 'openSelectorWidgetSurvey',
            name: 'Open Selector Widget Survey',
            description: 'A selector widget survey',
            type: SurveyType.Widget,
            questions: [{ id: 'q1', question: 'How are we doing?', type: SurveyQuestionType.Open }],
            appearance: { widgetType: SurveyWidgetType.Selector, widgetSelector: '.my-selector' },
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
        } as unknown as Survey

        host.getSurveys = vi.fn().mockImplementation((callback) => callback([survey]))
        document.body.innerHTML = '<div class="my-selector">Click Me</div>'

        const surveyPopup = () =>
            document.querySelector(getSurveyContainerClass(survey, true))?.shadowRoot?.querySelector('.ph-survey') ??
            null

        // attaches the click listener and renders the feedback widget into the shadow container
        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })

        // open the survey, as if the trigger element was clicked
        await act(async () => {
            window.dispatchEvent(new CustomEvent('ph:show_survey_widget', { detail: { surveyId: survey.id } }))
        })
        expect(surveyPopup()).not.toBeNull()

        // the trigger element is unmounted (e.g. a dropdown that hosts it closes) while the survey is open
        document.querySelector('.my-selector')!.remove()

        // the display poll runs again and finds the trigger gone
        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })

        // the open survey must still be in the DOM, not abruptly removed
        expect(surveyPopup()).not.toBeNull()
    })

    it('completes the deferred trigger teardown once the open survey is closed (issue #2036)', async () => {
        const survey = {
            id: 'openSelectorWidgetSurvey',
            name: 'Open Selector Widget Survey',
            description: 'A selector widget survey',
            type: SurveyType.Widget,
            questions: [{ id: 'q1', question: 'How are we doing?', type: SurveyQuestionType.Open }],
            appearance: { widgetType: SurveyWidgetType.Selector, widgetSelector: '.my-selector' },
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
        } as unknown as Survey

        host.getSurveys = vi.fn().mockImplementation((callback) => callback([survey]))
        document.body.innerHTML = '<div class="my-selector">Click Me</div>'

        const surveyPopup = () =>
            document.querySelector(getSurveyContainerClass(survey, true))?.shadowRoot?.querySelector('.ph-survey') ??
            null
        const widgetListeners = (surveyManager as any)._widgetSelectorListeners as Map<string, any>

        // attaches the click listener (marker attribute) and renders the feedback widget
        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })
        const triggerElement = document.querySelector('.my-selector')!
        expect(triggerElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(true)
        expect(widgetListeners.has(survey.id)).toBe(true)

        // open the survey, then unmount its trigger element while it is open
        await act(async () => {
            window.dispatchEvent(new CustomEvent('ph:show_survey_widget', { detail: { surveyId: survey.id } }))
        })
        expect(surveyPopup()).not.toBeNull()
        triggerElement.remove()

        // while the survey is open the teardown is deferred: nothing is cleaned up yet
        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })
        expect(surveyPopup()).not.toBeNull()
        expect(widgetListeners.has(survey.id)).toBe(true)
        expect(triggerElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(true)

        // close the survey (the popup unmounts), then let the display poll run again
        surveyPopup()!.remove()
        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })

        // now that _isWidgetSurveyOpen is false, the deferred teardown must actually complete:
        // the tracked listener is dropped and its marker attribute removed from the old element.
        expect(widgetListeners.has(survey.id)).toBe(false)
        expect(triggerElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(false)
    })

    it('detaches the old trigger listener when the selector resolves to a new element mid-survey (issue #2036)', async () => {
        const survey = {
            id: 'swapSelectorWidgetSurvey',
            name: 'Swap Selector Widget Survey',
            description: 'A selector widget survey',
            type: SurveyType.Widget,
            questions: [{ id: 'q1', question: 'How are we doing?', type: SurveyQuestionType.Open }],
            appearance: { widgetType: SurveyWidgetType.Selector, widgetSelector: '.my-selector' },
            conditions: null,
            start_date: '2021-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
        } as unknown as Survey

        host.getSurveys = vi.fn().mockImplementation((callback) => callback([survey]))
        document.body.innerHTML = '<div class="my-selector" id="first">Click Me</div>'

        const surveyPopup = () =>
            document.querySelector(getSurveyContainerClass(survey, true))?.shadowRoot?.querySelector('.ph-survey') ??
            null
        const widgetListeners = (surveyManager as any)._widgetSelectorListeners as Map<string, any>

        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })
        const firstElement = document.getElementById('first')!
        expect(firstElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(true)
        expect(widgetListeners.get(survey.id)?.element).toBe(firstElement)

        // open the survey, then swap the trigger: the selector now resolves to a different live
        // element while the survey is still open.
        await act(async () => {
            window.dispatchEvent(new CustomEvent('ph:show_survey_widget', { detail: { surveyId: survey.id } }))
        })
        expect(surveyPopup()).not.toBeNull()
        firstElement.remove()
        const secondElement = document.createElement('div')
        secondElement.className = 'my-selector'
        secondElement.id = 'second'
        document.body.appendChild(secondElement)

        await act(async () => {
            surveyManager.callSurveysAndEvaluateDisplayLogic()
        })

        // the open survey must stay put, and the listener must have moved to the new element with
        // no orphaned marker left on the old one (which would keep firing show_survey_widget).
        expect(surveyPopup()).not.toBeNull()
        expect(firstElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(false)
        expect(secondElement.hasAttribute('PHWidgetSurveyClickListener')).toBe(true)
        expect(widgetListeners.get(survey.id)?.element).toBe(secondElement)
    })

    test('callSurveysAndEvaluateDisplayLogic should not call surveys in focus', () => {
        host.getSurveys = vi.fn((callback) => callback(mockSurveys))

        surveyManager.getTestAPI().addSurveyToFocus({ id: 'survey1' })
        surveyManager.callSurveysAndEvaluateDisplayLogic()

        expect(host.getSurveys).toHaveBeenCalledTimes(1)
        expect(surveyManager.getTestAPI().surveyInFocus).toBe('survey1')
    })

    test('surveyInFocus handling works correctly with in callSurveysAndEvaluateDisplayLogic', () => {
        host.getSurveys = vi.fn((callback) => callback(mockSurveys))

        surveyManager.getTestAPI().addSurveyToFocus({ id: 'survey1' })
        surveyManager.callSurveysAndEvaluateDisplayLogic()

        const handlePopoverSurveyMock = vi
            .spyOn(surveyManager as any, 'handlePopoverSurvey')
            .mockImplementation(() => {})

        expect(host.getSurveys).toHaveBeenCalledTimes(1)
        expect(surveyManager.getTestAPI().surveyInFocus).toBe('survey1')
        expect(handlePopoverSurveyMock).not.toHaveBeenCalled()

        surveyManager.getTestAPI().removeSurveyFromFocus({ id: 'survey1', appearance: {}, type: SurveyType.Popover })

        surveyManager.callSurveysAndEvaluateDisplayLogic()

        expect(host.getSurveys).toHaveBeenCalledTimes(2)
        expect(surveyManager.getTestAPI().surveyInFocus).toBe(null)
        expect(handlePopoverSurveyMock).toHaveBeenCalledTimes(1)
    })

    test('sortSurveysByAppearanceDelay should sort surveys correctly', () => {
        const surveys: Survey[] = [
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 } },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 } },
            { id: '3', appearance: {} },
            { id: '4', appearance: { surveyPopupDelaySeconds: 8 } },
        ] as unknown as Survey[]

        const sortedSurveys = surveyManager.getTestAPI().sortSurveysByAppearanceDelay(surveys)

        expect(sortedSurveys).toEqual([
            { id: '3', appearance: {} },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 } },
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 } },
            { id: '4', appearance: { surveyPopupDelaySeconds: 8 } },
        ])
    })

    test('sortSurveysByAppearanceDelay should sort Always surveys last', () => {
        const surveys: Survey[] = [
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 }, schedule: 'event' },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 }, schedule: SurveySchedule.Always },
            { id: '3', appearance: {}, schedule: 'event' },
            { id: '4', appearance: { surveyPopupDelaySeconds: 8 }, schedule: SurveySchedule.Always },
            { id: '5', appearance: { surveyPopupDelaySeconds: 1 }, schedule: 'event' },
        ] as unknown as Survey[]

        const sortedSurveys = surveyManager.getTestAPI().sortSurveysByAppearanceDelay(surveys)

        expect(sortedSurveys).toEqual([
            { id: '3', appearance: {}, schedule: 'event' },
            { id: '5', appearance: { surveyPopupDelaySeconds: 1 }, schedule: 'event' },
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 }, schedule: 'event' },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 }, schedule: SurveySchedule.Always },
            { id: '4', appearance: { surveyPopupDelaySeconds: 8 }, schedule: SurveySchedule.Always },
        ])
    })

    test('sortSurveysByAppearanceDelay should sort surveys in progress first', () => {
        const surveys: Survey[] = [
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 } },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 } },
        ] as unknown as Survey[]

        localStorage.setItem(
            `${SURVEY_IN_PROGRESS_PREFIX}1`,
            JSON.stringify({
                surveySubmissionId: '123',
            })
        )

        const sortedSurveys = surveyManager.getTestAPI().sortSurveysByAppearanceDelay(surveys)

        expect(sortedSurveys).toEqual([
            { id: '1', appearance: { surveyPopupDelaySeconds: 5 } },
            { id: '2', appearance: { surveyPopupDelaySeconds: 2 } },
        ])
    })

    describe('renderSurvey', () => {
        let surveyManager: SurveyManager
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: 'This is a question description',
                    descriptionContentType: 'text',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        } as unknown as Survey

        beforeEach(() => {
            surveyManager = createSurveyManager(host)
        })

        it('can render survey', () => {
            const surveyDiv = document.createElement('div')
            surveyDiv.id = 'survey-div'
            expect(surveyDiv.innerHTML).toBe('')
            surveyManager.renderSurvey(mockSurvey, surveyDiv)
            // surveys rendered with renderSurvey are unstyled.
            expect(surveyDiv.getElementsByTagName('style').length).toBe(0)
            expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
            expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
            const descriptionElement = surveyDiv.querySelector('.survey-question-description')
            expect(descriptionElement).not.toBeNull()
        })

        it('still renders the form when a stale persisted index points past the last question (issue #3575)', () => {
            // A prior completion/interaction can leave an in-progress index beyond the questions
            // array. Without clamping, the question renderer bails and the survey container is
            // injected but empty — the exact symptom reported in #3575.
            const staleSurvey = { ...mockSurvey, id: 'stale-index-survey' } as unknown as Survey
            setInProgressSurveyState(
                staleSurvey,
                {
                    surveySubmissionId: 'stale',
                    responses: {},
                    lastQuestionIndex: staleSurvey.questions.length, // out of range (only 0..length-1 are valid)
                    visitedIndices: [0],
                } as any,
                localStorage
            )

            const surveyDiv = document.createElement('div')
            surveyManager.renderSurvey(staleSurvey, surveyDiv)

            expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
            expect(surveyDiv.querySelector('.survey-box')?.getAttribute('data-question-index')).toBe('0')

            localStorage.clear()
        })

        it('does not navigate Back to a stale out-of-range visited index (issue #3575)', async () => {
            // A corrupt/stale persisted blob can carry a valid current index but a visitedIndices
            // array that points past the end of the questions array. Popping such an entry on Back
            // would send the renderer to a non-existent question and re-empty the container. The
            // restored visited indices must be filtered so Back always lands on a real question.
            //
            // Open questions schedule a 100ms autofocus setTimeout on mount. Unlike the
            // @testing-library render() tests (which auto-unmount in afterEach and clear it),
            // renderSurvey mounts Preact directly with no teardown, so that timer would outlive
            // the test as an orphan and trip CI's "worker failed to exit gracefully" guard. Fake
            // timers keep it from ever becoming a real pending handle.
            vi.useFakeTimers()
            const backSurvey = {
                ...mockSurvey,
                id: 'stale-visited-indices-survey',
                appearance: { ...(mockSurvey.appearance ?? {}), allowGoBack: true },
                questions: [
                    { id: 'q1', question: 'Question 1', type: SurveyQuestionType.Open, optional: true },
                    { id: 'q2', question: 'Question 2', type: SurveyQuestionType.Open, optional: true },
                ],
            } as unknown as Survey
            setInProgressSurveyState(
                backSurvey,
                {
                    surveySubmissionId: 'stale',
                    responses: {},
                    lastQuestionIndex: 1, // in range, so the whole blob is kept
                    visitedIndices: [0, backSurvey.questions.length], // trailing entry is out of range
                } as any,
                localStorage
            )

            const surveyDiv = document.createElement('div')
            document.body.appendChild(surveyDiv)
            surveyManager.renderSurvey(backSurvey, surveyDiv)

            expect(surveyDiv.querySelector('.survey-box')?.getAttribute('data-question-index')).toBe('1')

            const backButton = surveyDiv.querySelector<HTMLButtonElement>('.form-back')
            expect(backButton).not.toBeNull()
            await act(async () => {
                fireEvent.click(backButton!)
            })

            // Back must land on the real first question, not the stale out-of-range index.
            expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
            expect(surveyDiv.querySelector('.survey-box')?.getAttribute('data-question-index')).toBe('0')

            document.body.removeChild(surveyDiv)
            localStorage.clear()
            vi.useRealTimers()
        })

        it('exposes the current question index on .survey-box for embedders', () => {
            // Embedders rendering surveys via the API (e.g. the standalone hosted survey page)
            // need a reliable way to know which question is currently displayed so they can drive
            // their own progress UI. Reading data-question-index works for every question type,
            // including link questions which render no input/rating element.
            const surveyDiv = document.createElement('div')
            surveyManager.renderSurvey(mockSurvey, surveyDiv)
            const surveyBox = surveyDiv.querySelector('.survey-box')
            expect(surveyBox).not.toBeNull()
            expect(surveyBox?.getAttribute('data-question-index')).toBe('0')
        })

        it('updates data-question-index when navigating to the next question', async () => {
            const multiQuestionSurvey = {
                ...mockSurvey,
                questions: [
                    {
                        id: 'q1',
                        question: 'Question 1',
                        type: SurveyQuestionType.Open,
                        optional: true,
                    },
                    {
                        id: 'q2',
                        question: 'Question 2',
                        type: SurveyQuestionType.Open,
                        optional: true,
                    },
                ],
            } as unknown as Survey

            const surveyDiv = document.createElement('div')
            document.body.appendChild(surveyDiv)
            surveyManager.renderSurvey(multiQuestionSurvey, surveyDiv)

            expect(surveyDiv.querySelector('.survey-box')?.getAttribute('data-question-index')).toBe('0')

            const skipButton = surveyDiv.querySelector<HTMLButtonElement>('.form-skip')
            await act(async () => {
                fireEvent.click(skipButton!)
            })

            expect(surveyDiv.querySelector('.survey-box')?.getAttribute('data-question-index')).toBe('1')

            document.body.removeChild(surveyDiv)
        })
    })

    describe('renderSurvey with URL prefill', () => {
        let surveyManager: SurveyManager
        let originalLocation: string

        beforeEach(() => {
            originalLocation = window.location.href

            jsdom.reconfigure({ url: new URL(window.location.pathname, window.location.origin).href })
        })

        afterEach(() => {
            jsdom.reconfigure({ url: originalLocation })
        })

        it.each([
            {
                scenario: 'positive rating (branches to end)',
                search: '?q0=1',
                shouldShowConfirmation: true,
            },
            {
                scenario: 'negative rating (branches to next question)',
                search: '?q0=2',
                shouldShowConfirmation: false,
            },
        ])('should show confirmation=$shouldShowConfirmation for $scenario', ({ search, shouldShowConfirmation }) => {
            const host = createSurveyRenderContext({
                prefillFromUrl: true,
                canCapture: true,
                capture: vi.fn(),
                isFlagEnabled: vi.fn().mockReturnValue(true),
            })

            surveyManager = createSurveyManager(host)

            const survey: Survey = {
                id: 'prefill-render-survey',
                name: 'Prefill Render Survey',
                type: SurveyType.Popover,
                questions: [
                    {
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'How was the draft?',
                        scale: 2,
                        display: 'emoji',
                        skipSubmitButton: true,
                        branching: {
                            type: SurveyQuestionBranchingType.ResponseBased,
                            responseValues: { positive: SurveyQuestionBranchingType.End },
                        },
                    },
                    {
                        id: 'q2',
                        type: SurveyQuestionType.Open,
                        question: 'Tell us more',
                    },
                ],
                appearance: { displayThankYouMessage: true, thankYouMessageHeader: 'Thanks!' },
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            } as unknown as Survey

            jsdom.reconfigure({ url: new URL(search, window.location.href).href })

            const surveyDiv = document.createElement('div')
            surveyManager.renderSurvey(survey, surveyDiv)

            if (shouldShowConfirmation) {
                expect(surveyDiv.getElementsByClassName('thank-you-message').length).toBe(1)
                expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(0)
            } else {
                expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
                expect(surveyDiv.getElementsByClassName('thank-you-message').length).toBe(0)
            }
        })

        it('retains the auto-advanced prefilled answer through a later manual submit', async () => {
            localStorage.clear()
            const host = createSurveyRenderContext({
                prefillFromUrl: true,
                canCapture: true,
                capture: vi.fn(),
                isFlagEnabled: vi.fn().mockReturnValue(true),
            })
            surveyManager = createSurveyManager(host)

            const survey: Survey = {
                id: 'prefill-merge-survey',
                name: 'Prefill Merge Survey',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate the draft',
                        scale: 2,
                        display: 'emoji',
                        skipSubmitButton: true,
                    },
                    { id: 'q2', type: SurveyQuestionType.Open, question: 'Tell us more' },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            } as unknown as Survey

            // q0 (the rating) is prefilled and auto-advances; the open question is shown for manual submit.
            jsdom.reconfigure({ url: new URL('?q0=1', window.location.href).href })
            const surveyDiv = document.createElement('div')
            surveyManager.renderSurvey(survey, surveyDiv)

            const textarea = surveyDiv.querySelector('textarea')
            await act(async () => {
                fireEvent.input(textarea!, { target: { value: 'because reasons' } })
            })
            const submitButton = surveyDiv.querySelector<HTMLButtonElement>('.form-submit')
            await act(async () => {
                fireEvent.click(submitButton!)
            })

            // The manual submit must still carry the prefilled rating, not just the open answer —
            // both events share one submission id and merge server-side, so dropping it would clear it.
            expect(host.capture).toHaveBeenLastCalledWith(
                'survey sent',
                expect.objectContaining({
                    $survey_response_q1: 1,
                    $survey_response_q2: 'because reasons',
                })
            )
        })
    })

    describe('timeout management', () => {
        let host: MockSurveyRenderContext
        let surveyManager: SurveyManager
        let mockSurvey: Survey

        beforeEach(() => {
            vi.useFakeTimers()
            // Set up mocks
            host = createSurveyRenderContext({
                canCapture: true,
                capture: vi.fn(),
                isFlagEnabled: vi.fn().mockReturnValue(true),
            })

            surveyManager = createSurveyManager(host)

            mockSurvey = {
                id: 'delayed-survey',
                name: 'Delayed Survey',
                description: 'A survey with delay',
                type: SurveyType.Popover,
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
                questions: [
                    {
                        question: 'Test question?',
                        type: SurveyQuestionType.Open,
                        id: 'q1',
                    },
                ],
                appearance: {
                    surveyPopupDelaySeconds: 5,
                },
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
            }

            // Make the internal methods accessible for testing
            vi.spyOn(surveyManager as any, '_addSurveyToFocus')
            vi.spyOn(surveyManager as any, '_removeSurveyFromFocus')

            // Mock doesSurveyUrlMatch to always return true, used in handlePopoverSurvey
            vi.spyOn(surveyManager as any, 'handlePopoverSurvey').mockImplementation((survey: Survey) => {
                // Add survey to focus and create a timeout
                surveyManager.getTestAPI().addSurveyToFocus(survey)

                if (survey.appearance?.surveyPopupDelaySeconds) {
                    const timeoutId = window.setTimeout(() => {
                        // This simulates what would happen when the timeout completes
                        // In the real implementation, it would render the survey
                        surveyManager.getTestAPI().surveyTimeouts.delete(survey.id)
                    }, survey.appearance.surveyPopupDelaySeconds * 1000)
                    surveyManager.getTestAPI().surveyTimeouts.set(survey.id, timeoutId)
                }
            })
        })

        afterEach(() => {
            vi.useRealTimers()
            // restoreAllMocks (not clearAllMocks) so spies installed via vi.spyOn(global,
            // 'clearTimeout') below get their real implementation back. Left merely cleared,
            // the spy stays wrapped around whatever clearTimeout fake timers had installed when
            // the spy was created; once real timers are restored that reference is stale, and a
            // later test's SurveyManager.dispose() (which calls clearTimeout on any pending
            // timeout) throws "clearTimeout is not defined".
            vi.restoreAllMocks()
        })

        test('should track timeouts when scheduling delayed surveys', () => {
            surveyManager.getTestAPI().handlePopoverSurvey(mockSurvey)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(mockSurvey.id)).toBe(true)
        })

        test('should clear timeouts when removing survey from focus', () => {
            // Setup
            surveyManager.getTestAPI().handlePopoverSurvey(mockSurvey)
            const timeoutId = surveyManager.getTestAPI().surveyTimeouts.get(mockSurvey.id)
            expect(timeoutId).toBeDefined()

            // Test that clearTimeout is called with correct ID
            const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')
            surveyManager.getTestAPI().removeSurveyFromFocus(mockSurvey)
            expect(clearTimeoutSpy).toHaveBeenCalledWith(timeoutId)

            // Verify timeout was removed from map
            expect(surveyManager.getTestAPI().surveyTimeouts.has(mockSurvey.id)).toBe(false)
        })

        test('should manage multiple survey timeouts correctly', () => {
            // Setup first survey
            surveyManager.getTestAPI().handlePopoverSurvey(mockSurvey)
            const firstTimeoutId = surveyManager.getTestAPI().surveyTimeouts.get(mockSurvey.id)

            // Clear and reset to test second survey
            surveyManager.getTestAPI().removeSurveyFromFocus(mockSurvey)

            // Create and schedule second survey
            const mockSurvey2 = {
                ...mockSurvey,
                id: 'delayed-survey-2',
                appearance: {
                    surveyPopupDelaySeconds: 10,
                },
            }

            // Schedule second survey
            surveyManager.getTestAPI().handlePopoverSurvey(mockSurvey2)
            const secondTimeoutId = surveyManager.getTestAPI().surveyTimeouts.get(mockSurvey2.id)

            // Verify both timeouts are tracked separately
            expect(firstTimeoutId).not.toEqual(secondTimeoutId)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(mockSurvey2.id)
        })

        test('cancelSurvey should clear timeout and release focus for pending survey', () => {
            surveyManager.getTestAPI().handlePopoverSurvey(mockSurvey)
            expect(surveyManager.getTestAPI().surveyTimeouts.has(mockSurvey.id)).toBe(true)
            expect(surveyManager.getTestAPI().surveyInFocus).toBe(mockSurvey.id)

            const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')
            surveyManager.cancelSurvey(mockSurvey.id)

            expect(clearTimeoutSpy).toHaveBeenCalled()
            expect(surveyManager.getTestAPI().surveyTimeouts.has(mockSurvey.id)).toBe(false)
            expect(surveyManager.getTestAPI().surveyInFocus).toBeNull()
        })

        test('cancelSurvey should do nothing if survey has no pending timeout', () => {
            // Don't schedule the survey, just try to cancel it
            const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')
            surveyManager.cancelSurvey('non-existent-survey')

            expect(clearTimeoutSpy).not.toHaveBeenCalled()
        })
    })

    describe('re-renders the actual popup on a real language change', () => {
        const setNavigatorLanguage = (language: string): void => {
            Object.defineProperty(window.navigator, 'language', {
                value: language,
                configurable: true,
            })
        }

        const langSurvey: Survey = {
            id: 'lang-survey-1',
            name: 'Lang Survey',
            type: SurveyType.Popover,
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
            questions: [
                {
                    type: SurveyQuestionType.Open,
                    question: 'Hello?',
                    id: 'q1',
                    description: '',
                    translations: { fr: { question: 'Bonjour?' } },
                },
            ],
            appearance: {},
            conditions: null,
            start_date: '2024-01-01T00:00:00.000Z',
            end_date: null,
            current_iteration: null,
            current_iteration_start_date: null,
            feature_flag_keys: [],
        } as unknown as Survey

        const originalLanguage = window.navigator.language

        afterEach(() => {
            setNavigatorLanguage(originalLanguage)
            document.getElementsByTagName('html')[0].innerHTML = ''
        })

        it('updates the rendered question text and keeps the typed answer when the language changes', () => {
            setNavigatorLanguage('en')
            host.getCachedSurveys = vi.fn().mockReturnValue([langSurvey])

            surveyManager.handlePopoverSurvey(langSurvey)

            const { shadow } = retrieveSurveyShadow(langSurvey, host)
            const textarea = within(shadow as unknown as HTMLElement).getByRole('textbox') as HTMLTextAreaElement
            expect(within(shadow as unknown as HTMLElement).getByText('Hello?')).toBeInTheDocument()

            fireEvent.input(textarea, { target: { value: 'my in-progress answer' } })
            expect(textarea.value).toBe('my in-progress answer')

            setNavigatorLanguage('fr')
            act(() => {
                window.dispatchEvent(new Event('languagechange'))
            })

            expect(within(shadow as unknown as HTMLElement).getByText('Bonjour?')).toBeInTheDocument()
            const textareaAfter = within(shadow as unknown as HTMLElement).getByRole('textbox') as HTMLTextAreaElement
            expect(textareaAfter.value).toBe('my in-progress answer')
        })

        it('renders in the flipped language once a delayed popup elapses, even though the flip happened mid-delay', () => {
            vi.useFakeTimers()
            try {
                setNavigatorLanguage('en')
                host.getCachedSurveys = vi.fn().mockReturnValue([langSurvey])

                surveyManager.handlePopoverSurvey({
                    ...langSurvey,
                    appearance: { surveyPopupDelaySeconds: 5 },
                })

                // Flip the language while the popup is still counting down its delay.
                setNavigatorLanguage('fr')
                act(() => {
                    window.dispatchEvent(new Event('languagechange'))
                })

                act(() => {
                    vi.advanceTimersByTime(5000)
                })

                const { shadow } = retrieveSurveyShadow(langSurvey, host)
                expect(within(shadow as unknown as HTMLElement).getByText('Bonjour?')).toBeInTheDocument()
            } finally {
                vi.useRealTimers()
            }
        })

        it('keeps display overrides (position) applied after a language change', () => {
            setNavigatorLanguage('en')
            host.getCachedSurveys = vi.fn().mockReturnValue([langSurvey])

            surveyManager.handlePopoverSurvey(langSurvey, {
                ignoreConditions: false,
                ignoreDelay: false,
                displayType: DisplaySurveyType.Popover,
                position: SurveyPosition.TopLeft,
            })

            const { shadow } = retrieveSurveyShadow(langSurvey, host)
            const container = (shadow as unknown as HTMLElement).querySelector('.ph-survey') as HTMLElement
            expect(container.style.left).toBe('0px')
            expect(container.style.right).toBe('')

            setNavigatorLanguage('fr')
            act(() => {
                window.dispatchEvent(new Event('languagechange'))
            })

            const containerAfter = (shadow as unknown as HTMLElement).querySelector('.ph-survey') as HTMLElement
            expect(containerAfter.style.left).toBe('0px')
            expect(containerAfter.style.right).toBe('')
        })

        it('keeps the shuffled question order stable across a language change', () => {
            // With only 2 questions, getDisplayOrderQuestions's reverseIfUnshuffled makes the
            // "shuffled" order deterministic (there's only one non-identity permutation), so a
            // reshuffle-on-every-render bug would be invisible. 4 questions give 24 possible
            // orders, so recomputing on every render would show up as a different order almost
            // every time. Repeat with a fresh survey id (and shadow root) per trial so a flaky
            // pass doesn't mask a regression.
            for (let trial = 0; trial < 10; trial++) {
                const shuffledSurvey: Survey = {
                    id: `shuffled-lang-survey-${trial}`,
                    name: 'Shuffled Lang Survey',
                    type: SurveyType.Popover,
                    linked_flag_key: null,
                    targeting_flag_key: null,
                    internal_targeting_flag_key: null,
                    questions: ['q1', 'q2', 'q3', 'q4'].map((id) => ({
                        type: SurveyQuestionType.Open,
                        question: `${id.toUpperCase()}-EN`,
                        id,
                        description: '',
                        translations: { fr: { question: `${id.toUpperCase()}-FR` } },
                    })),
                    appearance: { shuffleQuestions: true },
                    conditions: null,
                    start_date: '2024-01-01T00:00:00.000Z',
                    end_date: null,
                    current_iteration: null,
                    current_iteration_start_date: null,
                    feature_flag_keys: [],
                } as unknown as Survey

                setNavigatorLanguage('en')
                host.getCachedSurveys = vi.fn().mockReturnValue([shuffledSurvey])

                surveyManager.handlePopoverSurvey(shuffledSurvey)

                const { shadow } = retrieveSurveyShadow(shuffledSurvey, host)
                const shadowEl = shadow as unknown as HTMLElement
                // Whichever question the (random) shuffle put first is the one that must still
                // be shown first — with its translation, not some other question's — after the
                // language change below.
                const firstQuestionId = ['q1', 'q2', 'q3', 'q4'].find((id) =>
                    Boolean(within(shadowEl).queryByText(`${id.toUpperCase()}-EN`))
                )
                expect(firstQuestionId).toBeDefined()

                setNavigatorLanguage('fr')
                act(() => {
                    window.dispatchEvent(new Event('languagechange'))
                })

                expect(within(shadowEl).getByText(`${firstQuestionId!.toUpperCase()}-FR`)).toBeInTheDocument()
                for (const otherId of ['q1', 'q2', 'q3', 'q4'].filter((id) => id !== firstQuestionId)) {
                    expect(within(shadowEl).queryByText(`${otherId.toUpperCase()}-FR`)).not.toBeInTheDocument()
                }

                surveyManager.getTestAPI().removeSurveyFromFocus(shuffledSurvey)
            }
        })
    })

    describe('checkFlags', () => {
        it('should return true when no feature flags are specified', () => {
            const survey = { id: '123', questions: [] } as Survey
            const result = surveyManager.getTestAPI().checkFlags(survey)
            expect(result).toBe(true)
        })

        it('should return true when all feature flags are enabled', () => {
            const survey = {
                id: '123',
                questions: [],
                feature_flag_keys: [
                    { key: 'flag1', value: 'flag-1' },
                    { key: 'flag2', value: 'flag-2' },
                ],
            } as Survey

            vi.spyOn(host, 'isFlagEnabled').mockImplementation(() => true)

            const result = surveyManager.getTestAPI().checkFlags(survey)
            expect(result).toBe(true)
        })

        it('should return false when any feature flag is disabled', () => {
            const survey = {
                id: '123',
                questions: [],
                feature_flag_keys: [
                    { key: 'flag1', value: 'flag-1' },
                    { key: 'flag2', value: 'flag-2' },
                ],
            } as Survey

            vi.spyOn(host, 'isFlagEnabled').mockImplementation((flag) => (flag === 'flag-1' ? true : false))

            const result = surveyManager.getTestAPI().checkFlags(survey)
            expect(result).toBe(false)
        })

        it('should ignore feature flags with missing key or value', () => {
            const survey = {
                id: '123',
                questions: [],
                feature_flag_keys: [
                    { key: '', value: 'flag-1' },
                    { key: 'flag2', value: '' },
                    { key: 'flag3', value: 'flag-3' },
                ],
            } as Survey

            vi.spyOn(host, 'isFlagEnabled').mockImplementation(() => true)

            const result = surveyManager.getTestAPI().checkFlags(survey)
            expect(result).toBe(true)
        })
    })

    describe('URL prefill auto-submit behavior', () => {
        let host: MockSurveyRenderContext
        let surveyManager: SurveyManager
        let originalLocation: string

        beforeEach(() => {
            localStorage.clear()
            vi.clearAllMocks()

            originalLocation = window.location.href

            jsdom.reconfigure({ url: new URL(window.location.pathname, window.location.origin).href })

            host = createSurveyRenderContext({
                canCapture: true,
                capture: vi.fn(),
                isFlagEnabled: vi.fn().mockReturnValue(true),
            })

            surveyManager = createSurveyManager(host)
        })

        afterEach(() => {
            jsdom.reconfigure({ url: originalLocation })
        })

        it('should auto-submit prefilled responses when skipSubmitButton is true and enable_partial_responses is true', () => {
            const survey: Survey = {
                id: 'prefill-survey',
                name: 'Prefill Survey',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: true,
                    },
                    {
                        id: 'q2',
                        type: SurveyQuestionType.Open,
                        question: 'Any feedback?',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).toHaveBeenCalledWith(
                'survey sent',
                expect.objectContaining({
                    $survey_id: 'prefill-survey',
                    $survey_response_q1: 8,
                    $survey_completed: false,
                })
            )
        })

        it('should not auto-submit a prefilled rating of 0 on a 1-5 scale', () => {
            const survey: Survey = {
                id: 'prefill-survey-five',
                name: 'Prefill Survey Five',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'How satisfied are you?',
                        scale: 5,
                        display: 'emoji',
                        lowerBoundLabel: 'Not satisfied',
                        upperBoundLabel: 'Very satisfied',
                        skipSubmitButton: true,
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=0', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).not.toHaveBeenCalledWith('survey sent', expect.anything())
        })

        it.each(['URL', 'initial responses'])(
            'does not skip a rejected required rating when another %s prefill is valid',
            (source) => {
                const survey: Survey = {
                    id: 'mixed-prefill-survey',
                    name: 'Mixed Prefill Survey',
                    type: SurveyType.Popover,
                    enable_partial_responses: true,
                    questions: [
                        {
                            id: 'required-rating',
                            type: SurveyQuestionType.Rating,
                            question: 'How satisfied are you?',
                            scale: 5,
                            display: 'emoji',
                            lowerBoundLabel: 'Not satisfied',
                            upperBoundLabel: 'Very satisfied',
                            optional: false,
                            skipSubmitButton: true,
                        },
                        {
                            id: 'choice',
                            type: SurveyQuestionType.SingleChoice,
                            question: 'Would you recommend us?',
                            choices: ['Yes', 'No'],
                            skipSubmitButton: true,
                        },
                    ],
                    appearance: {},
                    conditions: null,
                    start_date: '2021-01-01T00:00:00.000Z',
                    end_date: null,
                    current_iteration: null,
                    current_iteration_start_date: null,
                    feature_flag_keys: [],
                    linked_flag_key: null,
                    targeting_flag_key: null,
                    internal_targeting_flag_key: null,
                }

                jsdom.reconfigure({ url: new URL('?q0=0&q1=1', window.location.href).href })
                const completed =
                    source === 'URL'
                        ? (surveyManager as any)._handleUrlPrefill(survey)
                        : (surveyManager as any)._handleInitialResponses(survey, { 0: 0, 1: 1 })

                expect(completed).toBe(false)
                expect(host.capture).not.toHaveBeenCalledWith('survey sent', expect.anything())
                const progress = JSON.parse(localStorage.getItem(`${SURVEY_IN_PROGRESS_PREFIX}${survey.id}`)!)
                expect(progress.lastQuestionIndex).toBe(0)
                expect(progress.visitedIndices).toEqual([])
                expect(progress.responses).toEqual({ $survey_response_choice: 'No' })
            }
        )

        it('should include caller-provided properties in the auto-submitted prefill event', () => {
            const survey: Survey = {
                id: 'prefill-survey-props',
                name: 'Prefill Survey Props',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: true,
                    },
                    {
                        id: 'q2',
                        type: SurveyQuestionType.Open,
                        question: 'Any feedback?',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey, null, { account_number: 'A12345', month: 'January' })

            expect(host.capture).toHaveBeenCalledWith(
                'survey sent',
                expect.objectContaining({
                    $survey_id: 'prefill-survey-props',
                    $survey_response_q1: 8,
                    account_number: 'A12345',
                    month: 'January',
                })
            )
        })

        it('should NOT auto-submit when skipSubmitButton is false, even with enable_partial_responses true', () => {
            const survey: Survey = {
                id: 'prefill-survey-no-skip',
                name: 'Prefill Survey No Skip',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: false,
                    },
                    {
                        id: 'q2',
                        type: SurveyQuestionType.Open,
                        question: 'Any feedback?',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).not.toHaveBeenCalled()
        })

        it('should NOT auto-submit when enable_partial_responses is false, even with skipSubmitButton true', () => {
            const survey: Survey = {
                id: 'prefill-survey-no-partial',
                name: 'Prefill Survey No Partial',
                type: SurveyType.Popover,
                enable_partial_responses: false,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: true,
                    },
                    {
                        id: 'q2',
                        type: SurveyQuestionType.Open,
                        question: 'Any feedback?',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).not.toHaveBeenCalled()
        })

        it('should auto-submit when all questions are prefilled with skipSubmitButton true (survey completed)', () => {
            const survey: Survey = {
                id: 'prefill-survey-complete',
                name: 'Prefill Survey Complete',
                type: SurveyType.Popover,
                enable_partial_responses: false,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: true,
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).toHaveBeenCalledWith(
                'survey sent',
                expect.objectContaining({
                    $survey_id: 'prefill-survey-complete',
                    $survey_response_q1: 8,
                    $survey_completed: true,
                })
            )
        })

        it('should only include skipped responses in auto-submit, not all prefilled responses', () => {
            const survey: Survey = {
                id: 'prefill-survey-partial',
                name: 'Prefill Survey Partial',
                type: SurveyType.Popover,
                enable_partial_responses: true,
                questions: [
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q1',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate us',
                        scale: 10,
                        skipSubmitButton: true,
                    },
                    {
                        display: 'number',
                        lowerBoundLabel: 'Low',
                        upperBoundLabel: 'High',
                        id: 'q2',
                        type: SurveyQuestionType.Rating,
                        question: 'Rate again',
                        scale: 10,
                        skipSubmitButton: false,
                    },
                    {
                        id: 'q3',
                        type: SurveyQuestionType.Open,
                        question: 'Any feedback?',
                    },
                ],
                appearance: {},
                conditions: null,
                start_date: '2021-01-01T00:00:00.000Z',
                end_date: null,
                current_iteration: null,
                current_iteration_start_date: null,
                feature_flag_keys: [],
                linked_flag_key: null,
                targeting_flag_key: null,
                internal_targeting_flag_key: null,
            }

            jsdom.reconfigure({ url: new URL('?q0=8&q1=5', window.location.href).href })
            ;(surveyManager as any)._handleUrlPrefill(survey)

            expect(host.capture).toHaveBeenCalledWith(
                'survey sent',
                expect.objectContaining({
                    $survey_id: 'prefill-survey-partial',
                    $survey_response_q1: 8,
                    $survey_completed: false,
                })
            )
            expect(host.capture).toHaveBeenCalledWith(
                'survey sent',
                expect.not.objectContaining({
                    $survey_response_q2: 5,
                })
            )
        })
    })
})

describe('usePopupVisibility URL changes should hide surveys accordingly', () => {
    let posthog: MockSurveyRenderContext
    let mockRemoveSurveyFromFocus: Mock
    let originalLocationHref: string
    let originalPushState: typeof window.history.pushState
    let originalReplaceState: typeof window.history.replaceState

    beforeEach(() => {
        vi.useFakeTimers()
    })

    const createTestSurvey = (urlCondition?: { url: string; urlMatchType?: string }): Survey =>
        ({
            id: 'test-survey',
            name: 'Test Survey',
            description: 'Test Survey Description',
            type: SurveyType.Popover,
            questions: [
                {
                    type: SurveyQuestionType.Open,
                    question: 'What do you think?',
                },
            ],
            conditions: urlCondition ? { url: urlCondition.url, urlMatchType: urlCondition.urlMatchType } : undefined,
            start_date: new Date().toISOString(),
            end_date: null,
            feature_flag_keys: null,
            linked_flag_key: null,
            targeting_flag_key: null,
            internal_targeting_flag_key: null,
            appearance: {},
        }) as Survey

    beforeEach(() => {
        // Mock survey runtime host
        posthog = createSurveyRenderContext({ capture: vi.fn(), canCapture: true })

        mockRemoveSurveyFromFocus = vi.fn()

        // Store original history methods
        originalPushState = window.history.pushState
        originalReplaceState = window.history.replaceState

        // Store original location and set initial location
        originalLocationHref = window.location.href
        jsdom.reconfigure({ url: 'https://example.com' })
    })

    afterEach(() => {
        // Restore original history methods
        window.history.pushState = originalPushState
        window.history.replaceState = originalReplaceState

        // Restore original location
        jsdom.reconfigure({ url: originalLocationHref })
    })

    it('should not hide survey when URL matches - exact match', () => {
        const survey = createTestSurvey({ url: 'https://example.com/path1', urlMatchType: 'exact' })
        jsdom.reconfigure({ url: 'https://example.com/path1' })
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            window.history.pushState({}, '', '/path1')
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
        expect(result.current.isPopupVisible).toBe(true)
    })

    it('should hide survey when URL changes to non-matching - exact match', () => {
        const survey = createTestSurvey({ url: '/path1', urlMatchType: 'exact' })
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            window.history.pushState({}, '', '/path2')
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledTimes(1)
        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(result.current.isPopupVisible).toBe(false)
    })

    it('should not hide survey when URL matches - contains', () => {
        const survey = createTestSurvey({ url: 'path', urlMatchType: 'icontains' })

        // Set initial URL to a matching path before rendering the hook
        jsdom.reconfigure({ url: 'https://example.com/path' })

        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            window.history.pushState({}, '', '/path/subpage')
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
        expect(result.current.isPopupVisible).toBe(true)
    })

    it('should handle replaceState URL changes', () => {
        const survey = createTestSurvey({ url: 'path', urlMatchType: 'icontains' })
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            window.history.replaceState({}, '', '/other/page')
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(result.current.isPopupVisible).toBe(false)
    })

    it('should handle browser back/forward navigation', () => {
        const survey = createTestSurvey({ url: 'path', urlMatchType: 'icontains' })
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            jsdom.reconfigure({ url: 'https://example.com/other/page' })
            window.dispatchEvent(new Event('popstate'))
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledTimes(1)
        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(result.current.isPopupVisible).toBe(false)
    })

    it('should handle hash-based navigation', () => {
        const survey = createTestSurvey({ url: 'path', urlMatchType: 'icontains' })
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        act(() => {
            jsdom.reconfigure({ url: 'https://example.com/other/page#/hash' })
            window.dispatchEvent(new Event('hashchange'))
        })

        // expect mockremoveSurvey to have been called only once
        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledTimes(1)
        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(result.current.isPopupVisible).toBe(false)
    })

    it('should restore original history methods on unmount', () => {
        const survey = createTestSurvey({ url: 'path', urlMatchType: 'icontains' })
        const { unmount } = renderHook(() =>
            usePopupVisibility(survey, posthog, 0, false, mockRemoveSurveyFromFocus, false)
        )

        unmount()

        expect(window.history.pushState).toBe(originalPushState)
        expect(window.history.replaceState).toBe(originalReplaceState)
    })

    it('should not show delayed survey if URL no longer matches when delay expires', () => {
        // Create a survey with a URL condition and a 2 second delay
        const survey = createTestSurvey({
            url: '/initial-path',
            urlMatchType: 'exact',
        })
        survey.appearance = { surveyPopupDelaySeconds: 2 }

        // Set initial matching URL
        jsdom.reconfigure({ url: 'https://example.com/initial-path' })

        // Ensure clearTimeout is defined in the global scope for this test
        if (typeof global.clearTimeout === 'undefined') {
            global.clearTimeout = vi.fn()
        }

        // Start the survey visibility hook
        const { result } = renderHook(() =>
            usePopupVisibility(survey, posthog, 2000, false, mockRemoveSurveyFromFocus, false)
        )

        // Initially the survey should not be visible (due to delay)
        expect(result.current.isPopupVisible).toBe(false)

        // Change URL to non-matching path before delay expires
        act(() => {
            jsdom.reconfigure({ url: 'https://example.com/different-path' })
            window.dispatchEvent(new Event('popstate'))
        })

        // Advance timers past the delay
        act(() => {
            vi.runAllTimers()
        })

        // Survey should still not be visible since URL no longer matches
        expect(result.current.isPopupVisible).toBe(false)
        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
    })
})

describe('useHideSurveyOnURLChange', () => {
    let originalLocationHref: string
    let originalPushState: typeof window.history.pushState
    let originalReplaceState: typeof window.history.replaceState
    let mockRemoveSurveyFromFocus: Mock
    let mockSetSurveyVisible: Mock

    const BASE_SURVEY = {
        id: 'test-survey',
        type: SurveyType.Popover,
        appearance: {},
    }

    beforeEach(() => {
        // Store original history methods
        originalPushState = window.history.pushState
        originalReplaceState = window.history.replaceState
        mockRemoveSurveyFromFocus = vi.fn()
        mockSetSurveyVisible = vi.fn()

        // Store original location and set initial location
        originalLocationHref = window.location.href
        jsdom.reconfigure({ url: 'https://example.com' })
    })

    afterEach(() => {
        // Restore original history methods
        window.history.pushState = originalPushState
        window.history.replaceState = originalReplaceState

        // Restore original location
        jsdom.reconfigure({ url: originalLocationHref })

        vi.clearAllMocks()
    })

    it('should not do anything in preview mode', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: true,
            })
        )

        act(() => {
            window.history.pushState({}, '', '/different-path')
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
        expect(mockSetSurveyVisible).not.toHaveBeenCalled()
    })

    it('should not do anything if no URL conditions are set', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: { cancelEvents: null, events: null, actions: null },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            window.history.pushState({}, '', '/different-path')
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
        expect(mockSetSurveyVisible).not.toHaveBeenCalled()
    })

    it('should handle pushState navigation', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            window.history.pushState({}, '', '/different-path')
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(mockSetSurveyVisible).toHaveBeenCalledWith(false)
    })

    it('should handle replaceState navigation', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            window.history.replaceState({}, '', '/different-path')
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(mockSetSurveyVisible).toHaveBeenCalledWith(false)
    })

    it('should handle popstate events', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            jsdom.reconfigure({ url: 'https://different.com' })
            window.dispatchEvent(new Event('popstate'))
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(mockSetSurveyVisible).toHaveBeenCalledWith(false)
    })

    it('should handle hashchange events', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            jsdom.reconfigure({ url: 'https://different.com/#/some-hash' })
            window.dispatchEvent(new Event('hashchange'))
        })

        expect(mockRemoveSurveyFromFocus).toHaveBeenCalledWith(survey)
        expect(mockSetSurveyVisible).toHaveBeenCalledWith(false)
    })

    it('should clean up event listeners and history methods on unmount', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'exact' as const,
                events: null,
                actions: null,
            },
        }

        const { unmount } = renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        unmount()

        expect(window.history.pushState).toBe(originalPushState)
        expect(window.history.replaceState).toBe(originalReplaceState)

        // Verify that events don't trigger callbacks after unmount
        act(() => {
            window.dispatchEvent(new Event('popstate'))
            window.dispatchEvent(new Event('hashchange'))
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
        expect(mockSetSurveyVisible).not.toHaveBeenCalled()
    })

    it('should keep survey visible when URL still matches after navigation', () => {
        const survey = {
            ...BASE_SURVEY,
            conditions: {
                cancelEvents: null,
                url: 'example.com',
                urlMatchType: 'icontains' as const,
                events: null,
                actions: null,
            },
        }

        renderHook(() =>
            useHideSurveyOnURLChange({
                survey,
                removeSurveyFromFocus: mockRemoveSurveyFromFocus,
                setSurveyVisible: mockSetSurveyVisible,
                isPreviewMode: false,
            })
        )

        act(() => {
            window.history.pushState({}, '', '/some-path')
        })

        expect(mockRemoveSurveyFromFocus).not.toHaveBeenCalled()
    })
})

describe('preview renders', () => {
    beforeEach(() => {
        // we have to manually reset the DOM before each test
        document.getElementsByTagName('html')[0].innerHTML = ''
        localStorage.clear()
        vi.clearAllMocks()
    })

    test('renderSurveysPreview', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: 'This is a question description',
                    descriptionContentType: 'text',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        expect(surveyDiv.innerHTML).toBe('')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: surveyDiv, previewPageIndex: 0 })
        expect(surveyDiv.getElementsByTagName('style').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
    })

    test('renderSurveysPreview renders the intro screen for the intro sentinel page index (-1)', () => {
        const mockSurvey = {
            id: 'testSurveyIntro',
            name: 'Test survey with intro',
            type: SurveyType.Popover,
            appearance: {
                displayIntroScreen: true,
                introScreenHeader: 'Welcome!',
                introScreenDescription: 'Two quick questions.',
                introScreenButtonText: 'Get started',
            },
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: 'This is a question description',
                    descriptionContentType: 'text',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: surveyDiv, previewPageIndex: -1 })
        expect(surveyDiv.getElementsByClassName('intro-screen').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(0)
        expect(surveyDiv.querySelector('.intro-screen-header')!.textContent).toBe('Welcome!')
        expect(surveyDiv.querySelector('.intro-screen-body')!.textContent).toBe('Two quick questions.')
        expect(surveyDiv.querySelector('.form-submit')!.textContent).toBe('Get started')

        // Page index 0 renders the first question, not the intro
        const questionDiv = document.createElement('div')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: questionDiv, previewPageIndex: 0 })
        expect(questionDiv.getElementsByClassName('intro-screen').length).toBe(0)
        expect(questionDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(questionDiv.getElementsByClassName('survey-question').length).toBe(1)
    })

    test('renderSurveysPreview marks up question with html when no content type is selected by default', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: '<h3>This is a question description</h3>',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        expect(surveyDiv.innerHTML).toBe('')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: surveyDiv, previewPageIndex: 0 })
        expect(surveyDiv.getElementsByTagName('style').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
        const descriptionElement = surveyDiv.querySelector('.survey-question-description')
        expect(descriptionElement).not.toBeNull()
        expect(descriptionElement!.innerHTML).toBe('<h3>This is a question description</h3>')
    })

    test('renderSurveysPreview marks up question with html when `html` content type is selected', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: '<h3>This is a question description</h3>',
                    descriptionContentType: 'html',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        expect(surveyDiv.innerHTML).toBe('')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: surveyDiv, previewPageIndex: 0 })
        expect(surveyDiv.getElementsByTagName('style').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
        const descriptionElement = surveyDiv.querySelector('.survey-question-description')
        expect(descriptionElement).not.toBeNull()
        expect(descriptionElement!.innerHTML).toBe('<h3>This is a question description</h3>')
    })

    test('renderSurveysPreview does not mark up html when when `text` content type is selected', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: '<h3>This is a question description</h3>',
                    descriptionContentType: 'text',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        expect(surveyDiv.innerHTML).toBe('')
        renderSurveysPreview({ survey: mockSurvey as Survey, parentElement: surveyDiv, previewPageIndex: 0 })
        expect(surveyDiv.getElementsByTagName('style').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
        const descriptionElement = surveyDiv.querySelector('.survey-question-description')
        expect(descriptionElement).not.toBeNull()
        expect(descriptionElement!.innerHTML).toBe('&lt;h3&gt;This is a question description&lt;/h3&gt;') // HTML is escaped
    })

    test('renderSurveysPreview does not mark up html when when the forceDisableHtml flag is passed in', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Popover,
            appearance: {},
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'How satisfied are you with our newest product?',
                    description: '<h3>This is a question description</h3>',
                    descriptionContentType: 'html',
                    type: SurveyQuestionType.Rating,
                    display: 'number',
                    scale: 10,
                    lowerBoundLabel: 'Not Satisfied',
                    upperBoundLabel: 'Very Satisfied',
                },
            ],
            conditions: { events: null, actions: null, cancelEvents: null },
            end_date: null,
            targeting_flag_key: null,
        }
        const surveyDiv = document.createElement('div')
        expect(surveyDiv.innerHTML).toBe('')
        renderSurveysPreview({
            survey: mockSurvey as Survey,
            parentElement: surveyDiv,
            previewPageIndex: 0,
            forceDisableHtml: true,
        })
        expect(surveyDiv.getElementsByTagName('style').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-form').length).toBe(1)
        expect(surveyDiv.getElementsByClassName('survey-question').length).toBe(1)
        const descriptionElement = surveyDiv.querySelector('.survey-question-description')
        expect(descriptionElement).not.toBeNull()
        expect(descriptionElement!.innerHTML).toBe('&lt;h3&gt;This is a question description&lt;/h3&gt;') // HTML is escaped
    })

    test('renderFeedbackWidgetPreview', () => {
        const mockSurvey = {
            id: 'testSurvey1',
            name: 'Test survey 1',
            type: SurveyType.Widget,
            appearance: { widgetLabel: 'preview test', widgetColor: 'black', widgetType: 'tab' },
            start_date: '2021-01-01T00:00:00.000Z',
            description: 'This is a survey description',
            linked_flag_key: null,
            questions: [
                {
                    question: 'What would you like to see next?',
                    type: SurveyQuestionType.Open,
                },
            ],
            end_date: null,
            targeting_flag_key: null,
        }
        const root = document.createElement('div')
        expect(root.innerHTML).toBe('')
        renderFeedbackWidgetPreview({ survey: mockSurvey as Survey, root })
        expect(root.getElementsByTagName('style').length).toBe(1)
        expect(root.getElementsByClassName('ph-survey-widget-tab').length).toBe(1)
        expect(root.getElementsByClassName('ph-survey-widget-tab')[0].innerHTML).toContain('preview test')
    })

    test('renderSurveysPreview navigates between questions when submitting answers in preview', async () => {
        function TestSurveyPreview() {
            const surveyPreviewRef = useRef<HTMLDivElement>(null)
            const [currentPageIndex, setCurrentPageIndex] = useState(0)

            const survey = {
                id: 'test-survey',
                name: 'Test Survey',
                description: 'Test Survey Description',
                type: SurveyType.Popover,
                questions: [
                    {
                        type: SurveyQuestionType.Open,
                        question: 'Question 1',
                        description: 'Description 1',
                        descriptionContentType: 'text',
                        id: 'question-a',
                    },
                    {
                        type: SurveyQuestionType.Open,
                        question: 'Question 2',
                        description: 'Description 2',
                        descriptionContentType: 'text',
                        id: 'question-b',
                    },
                ],
                appearance: {
                    backgroundColor: '#ffffff',
                    submitButtonText: 'Next',
                },
                start_date: '2024-01-01T00:00:00.000Z',
                end_date: null,
                targeting_flag_key: null,
                linked_flag_key: null,
                conditions: { events: null, actions: null, cancelEvents: null },
                feature_flag_keys: null, // Added this to fix type error
            } as Survey

            useEffect(() => {
                if (surveyPreviewRef.current) {
                    renderSurveysPreview({
                        survey,
                        parentElement: surveyPreviewRef.current,
                        previewPageIndex: currentPageIndex,
                        onPreviewSubmit: () => setCurrentPageIndex((prev) => prev + 1),
                    })
                }
            }, [currentPageIndex])

            return Preact.h('div', { ref: surveyPreviewRef })
        }

        // Render the test component
        const { container } = render(Preact.h(TestSurveyPreview, {}))

        // Check if we're on the first question
        expect(container.textContent).toContain('Question 1')
        expect(container.textContent).not.toContain('Question 2')

        // Find and fill the textarea
        const textarea = container.querySelector('textarea')

        await act(async () => {
            // Use fireEvent.input to trigger onInput handler (change event fires on blur)
            fireEvent.input(textarea!, { target: { value: 'Test answer' } })
        })

        // Find and click the submit button (using button type="button" instead of form-submit class)
        const submitButton = container.querySelectorAll('button[type="button"]')[1]

        await act(async () => {
            fireEvent.click(submitButton!)
        })

        // Check if we're on the second question
        expect(container.textContent).toContain('Question 2')
        expect(container.textContent).not.toContain('Question 1')
    })
})
