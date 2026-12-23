// @vitest-environment jsdom
import { PostHogSurveys } from '../../src/surveys'
import type { SurveysConfigSource } from '../../src/surveys-config'
import {
    clearInProgressSurveyState,
    getInProgressSurveyState,
    getSurveySeen,
    hasWaitPeriodPassed,
    setInProgressSurveyState,
} from '../../src/surveys/surveys-extension-utils'
import type { Survey } from '../../src/types/surveys'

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
    ])('reset() clears survey state written before switching from %s to %s', (from, to) => {
        let persistence = from
        const surveys = new PostHogSurveys({ get: () => ({ persistence }) } as unknown as SurveysConfigSource)
        surveys.markSurveyAsSeen(survey.id)
        setInProgressSurveyState(survey, state, from)

        persistence = to
        surveys.reset()

        for (const mode of [from, to]) {
            expect(getSurveySeen(survey, mode)).toBe(false)
            expect(hasWaitPeriodPassed(1, mode)).toBe(true)
            expect(getInProgressSurveyState(survey, mode)).toBeNull()
        }
    })
})
