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
const state = { surveySubmissionId: 'submission', responses: {} }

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
        expect(getSurveySeen(survey, persistence)).toBe(true)
        expect(hasWaitPeriodPassed(1, persistence)).toBe(false)
        expect(getInProgressSurveyState(survey, persistence)).toEqual(state)

        clearInProgressSurveyState(survey, persistence)
        expect(getInProgressSurveyState(survey, persistence)).toBeNull()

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
})
