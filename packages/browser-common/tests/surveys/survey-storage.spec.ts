// @vitest-environment jsdom
import '../helpers/surveys-setup'
import { createSurveyRenderContext } from '../helpers/survey-render-context'
import { cleanup, renderHook } from '@testing-library/preact'
import { SurveyManager, usePopupVisibility } from '../../src/surveys-renderer'
import { PostHogSurveys } from '../../src/surveys'
import type { SurveysConfigSource } from '../../src/surveys-config'
import {
    clearInProgressSurveyState,
    dismissedSurveyEvent,
    getInProgressSurveyState,
    getSurveySeen,
    hasWaitPeriodPassed,
    sendSurveyAbandonedEvent,
    sendSurveyEvent,
    setInProgressSurveyState,
} from '../../src/surveys/surveys-extension-utils'
import type { Survey } from '../../src/types/surveys'
import { getSurveyStorage } from '../../src/utils/survey-storage'
import { migrateSurveyStorage } from '../../src/utils/survey-utils'

const survey = { id: 'survey', current_iteration: null, conditions: null } as unknown as Survey
const state = { surveySubmissionId: 'submission', lastQuestionIndex: 0, responses: {} }

const createSurveys = (persistence: string) =>
    new PostHogSurveys({ get: () => ({ persistence }) } as unknown as SurveysConfigSource)

describe('survey storage follows persistence', () => {
    beforeEach(() => {
        localStorage.clear()
        createSurveys('memory').reset()
    })

    it.each(['memory', 'cookie', 'Memory'])('never writes to localStorage with %s persistence', (persistence) => {
        const surveys = createSurveys(persistence)

        surveys.markSurveyAsSeen(survey.id)
        setInProgressSurveyState(survey, state, persistence)

        expect(localStorage.length).toBe(0)
        expect(hasWaitPeriodPassed(1, persistence)).toBe(false)
        expect(getInProgressSurveyState(survey, persistence)).toEqual(state)

        clearInProgressSurveyState(survey, persistence)
        expect(getInProgressSurveyState(survey, persistence)).toBeNull()
        expect(getSurveySeen(survey, persistence)).toBe(true)

        surveys.reset()
        expect(getSurveySeen(survey, persistence)).toBe(false)
        expect(hasWaitPeriodPassed(1, persistence)).toBe(true)
    })

    it.each(['localStorage', 'localStorage+cookie', 'sessionStorage'])(
        'keeps using localStorage with %s persistence',
        (persistence) => {
            const surveys = createSurveys(persistence)

            surveys.markSurveyAsSeen(survey.id)

            expect(localStorage.getItem('seenSurvey_survey')).toBe('true')
            expect(localStorage.getItem('lastSeenSurveyDate')).not.toBeNull()

            surveys.reset()
            expect(localStorage.length).toBe(0)
        }
    )

    it.each(['localStorage', 'memory', 'cookie'])(
        'keeps a partially answered survey eligible with %s persistence',
        (persistence) => {
            setInProgressSurveyState(survey, state, persistence)
            createSurveys(persistence).markSurveyAsSeen(survey.id)

            expect(getSurveySeen(survey, persistence)).toBe(false)
        }
    )

    it.each(['memory', 'cookie'])(
        'ignores progress left in localStorage by an earlier version with %s persistence',
        (persistence) => {
            localStorage.setItem('inProgressSurvey_survey', JSON.stringify(state))
            createSurveys(persistence).markSurveyAsSeen(survey.id)

            expect(getSurveySeen(survey, persistence)).toBe(true)
        }
    )

    it.each([
        ['localStorage+cookie', 'memory'],
        ['memory', 'localStorage+cookie'],
    ])('reset() clears survey state moved from %s to %s', (from, to) => {
        let persistence = from
        const surveys = new PostHogSurveys({ get: () => ({ persistence }) } as unknown as SurveysConfigSource)
        surveys.markSurveyAsSeen(survey.id)
        setInProgressSurveyState(survey, state, from)

        persistence = to
        migrateSurveyStorage(from, to)
        expect(getSurveySeen(survey, to)).toBe(false) // still in progress
        expect(getInProgressSurveyState(survey, to)).toEqual(state)
        surveys.reset()

        for (const mode of [from, to]) {
            expect(getSurveySeen(survey, mode)).toBe(false)
            expect(hasWaitPeriodPassed(1, mode)).toBe(true)
            expect(getInProgressSurveyState(survey, mode)).toBeNull()
        }
    })

    it.each(['memory', 'cookie'])('reset() with %s persistence does not touch localStorage', (persistence) => {
        localStorage.setItem('seenSurvey_other', 'true')
        localStorage.setItem('lastSeenSurveyDate', '2026-01-01T00:00:00.000Z')
        const surveys = createSurveys(persistence)
        surveys.markSurveyAsSeen(survey.id)
        const storageSpy = vi.spyOn(window, 'localStorage', 'get')

        try {
            surveys.reset()
            expect(storageSpy).not.toHaveBeenCalled()
        } finally {
            storageSpy.mockRestore()
        }

        expect(getSurveySeen(survey, persistence)).toBe(false)
        expect(localStorage.getItem('seenSurvey_other')).toBe('true')
        expect(localStorage.getItem('lastSeenSurveyDate')).toBe('2026-01-01T00:00:00.000Z')
    })

    it('moves the remaining entries when one does not fit in localStorage', () => {
        const memory = getSurveyStorage('memory')
        memory.setItem('inProgressSurvey_survey', JSON.stringify(state))
        memory.setItem('seenSurvey_survey', 'true')
        const setItem = Storage.prototype.setItem
        const setItemSpy = vi
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(function (this: Storage, key, value) {
                if (key === 'inProgressSurvey_survey') {
                    throw new DOMException('full', 'QuotaExceededError')
                }
                setItem.call(this, key, value)
            })

        try {
            migrateSurveyStorage('memory', 'localStorage')
        } finally {
            setItemSpy.mockRestore()
        }

        expect(localStorage.getItem('seenSurvey_survey')).toBe('true')
        expect(memory.getItem('seenSurvey_survey')).toBeNull()
        expect(memory.getItem('inProgressSurvey_survey')).toBe(JSON.stringify(state))
    })

    it('skips an entry another tab removed while moving out of localStorage', () => {
        localStorage.setItem('seenSurvey_survey', 'true')
        const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockReturnValue(null)

        try {
            migrateSurveyStorage('localStorage', 'memory')
        } finally {
            getItemSpy.mockRestore()
        }

        expect(getSurveyStorage('memory').length).toBe(0)
    })
})

describe.each(['memory', 'cookie'])('survey events and renderer with %s persistence', (persistence) => {
    const popover = {
        id: 'survey',
        type: 'popover',
        start_date: '2020-01-01T00:00:00.000Z',
        current_iteration: null,
        conditions: null,
        questions: [],
    } as unknown as Survey

    const createHost = (cachedSurveys: Survey[] = []) => {
        const host = createSurveyRenderContext({ getCachedSurveys: () => cachedSurveys })
        Object.assign(host.config, { persistence })
        return host
    }

    beforeEach(() => {
        localStorage.clear()
        createSurveys(persistence).reset()
        // reset() keeps abandoned markers, so drop the one left by the previous case.
        getSurveyStorage(persistence).removeItem('abandonedSurvey_survey')
    })

    afterEach(cleanup)

    it('records a sent survey in memory', () => {
        setInProgressSurveyState(popover, state, persistence)

        sendSurveyEvent({
            survey: popover,
            responses: {},
            surveySubmissionId: 'submission',
            isSurveyCompleted: true,
            posthog: createHost(),
        })

        expect(localStorage.length).toBe(0)
        expect(getInProgressSurveyState(popover, persistence)).toBeNull()
        expect(getSurveySeen(popover, persistence)).toBe(true)
    })

    it('records a dismissed survey in memory', () => {
        const host = createHost()
        setInProgressSurveyState(popover, state, persistence)

        dismissedSurveyEvent(popover, host)

        expect(host.capture).toHaveBeenCalledWith(
            'survey dismissed',
            expect.objectContaining({ $survey_submission_id: 'submission' })
        )
        expect(localStorage.length).toBe(0)
        expect(getInProgressSurveyState(popover, persistence)).toBeNull()
        expect(getSurveySeen(popover, persistence)).toBe(true)
    })

    it('captures an abandoned survey once', () => {
        const host = createHost()
        setInProgressSurveyState(popover, state, persistence)

        sendSurveyAbandonedEvent(popover, host)
        sendSurveyAbandonedEvent(popover, host)

        expect(host.capture).toHaveBeenCalledTimes(1)
        expect(localStorage.length).toBe(0)
    })

    it('finds the survey in progress on page unload', () => {
        const host = createHost([popover])
        setInProgressSurveyState(popover, state, persistence)

        new SurveyManager(host).handlePageUnload()

        expect(host.capture).toHaveBeenCalledWith('survey abandoned', expect.anything(), { delivery: 'unload' })
        expect(localStorage.length).toBe(0)
    })

    it('keeps the last shown date in memory', () => {
        renderHook(() => usePopupVisibility(popover, createHost(), 0, false, vi.fn(), false))

        expect(localStorage.length).toBe(0)
        expect(hasWaitPeriodPassed(1, persistence)).toBe(false)
    })

    it('checks the wait period and the seen flag in memory', () => {
        const manager = new SurveyManager(createHost())
        createSurveys(persistence).markSurveyAsSeen(popover.id)

        const waiting = { ...popover, conditions: { seenSurveyWaitPeriodInDays: 1 } } as Survey
        expect(manager.checkSurveyEligibility(waiting).reason).toBe('Survey wait period has not passed')
        expect(manager.checkSurveyEligibility(popover).eligible).toBe(false)
        expect(localStorage.length).toBe(0)
    })

    it('keeps a survey in progress eligible past the internal targeting flag', () => {
        const targeted = { ...popover, internal_targeting_flag_key: 'internal-flag' }
        setInProgressSurveyState(targeted, state, persistence)

        expect(new SurveyManager(createHost()).checkSurveyEligibility(targeted).eligible).toBe(true)
    })
})
