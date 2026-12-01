// @vitest-environment jsdom
import '../helpers/surveys-setup'
import { createSurveyRenderContext } from '../helpers/survey-render-context'

import '@testing-library/jest-dom'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { SurveyPopup } from '../../src/surveys-renderer'
import { SurveyQuestionType, SurveyType } from '../../src/survey-constants'
import type { Survey, SurveyQuestion } from '../../src/types/surveys'

vi.mock('../../src/surveys/surveys-extension-utils', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/surveys/surveys-extension-utils')>()),
    sendSurveyEvent: vi.fn(),
    dismissedSurveyEvent: vi.fn(),
}))

const host = createSurveyRenderContext({
    capture: vi.fn(),
    canCapture: true,
    reloadFlags: vi.fn(),
})

const buildSurvey = (question: SurveyQuestion): Survey => ({
    id: 'skip-survey',
    name: 'Skip Survey',
    description: '',
    type: SurveyType.Popover,
    feature_flag_keys: null,
    linked_flag_key: null,
    targeting_flag_key: null,
    internal_targeting_flag_key: null,
    questions: [question],
    appearance: { submitButtonText: 'Submit', whiteLabel: true },
    conditions: null,
    start_date: null,
    end_date: null,
    current_iteration: null,
    current_iteration_start_date: null,
    schedule: null,
})

const renderSurvey = (question: SurveyQuestion) =>
    render(<SurveyPopup survey={buildSurvey(question)} removeSurveyFromFocus={vi.fn()} isPopup posthog={host as any} />)

describe('Surveys: skip button', () => {
    beforeEach(() => {
        cleanup()
        localStorage.clear()
    })

    test('optional rating question shows Skip until a rating is picked', () => {
        renderSurvey({
            type: SurveyQuestionType.Rating,
            question: 'Rate us',
            id: 'q1',
            display: 'number',
            scale: 5,
            optional: true,
        } as SurveyQuestion)

        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
        fireEvent.click(screen.getByRole('button', { name: 'Rate 3' }))
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
    })

    test('optional open question shows Skip until text is typed', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true })

        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
        fireEvent.input(screen.getByRole('textbox'), { target: { value: 'because' } })
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    })

    test('optional single choice question shows Skip until a choice is picked', () => {
        renderSurvey({
            type: SurveyQuestionType.SingleChoice,
            question: 'Pick',
            id: 'q1',
            choices: ['A', 'B'],
            optional: true,
        })

        expect(screen.getByRole('button', { name: 'Skip' })).toBeEnabled()
        fireEvent.click(screen.getByRole('radio', { name: 'A' }))
        expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
    })

    test('required question never shows Skip', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1' })

        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
        expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
    })

    test('custom buttonText wins over Skip', () => {
        renderSurvey({ type: SurveyQuestionType.Open, question: 'Why?', id: 'q1', optional: true, buttonText: 'Go' })

        expect(screen.getByRole('button', { name: 'Go' })).toBeEnabled()
        expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
    })
})
